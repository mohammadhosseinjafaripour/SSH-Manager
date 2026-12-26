import { describe, expect, it } from 'vitest'
import {
  applyCdCommand,
  createOsc7Watcher,
  parseOsc7Payload,
  type CwdState
} from '../src/main/ssh/cwd-tracker'
import { OSC7_PROBE_LINE, TMOUT_SETUP_LINE, createEchoSuppressor } from '../src/main/ssh/hidden-setup'

const start = (): CwdState => ({ cwd: '/home/ubuntu', home: '/home/ubuntu', prev: null })

describe('applyCdCommand', () => {
  it('handles absolute, relative, parent and home targets', () => {
    expect(applyCdCommand('cd /var/log', start())).toEqual({
      cwd: '/var/log',
      prev: '/home/ubuntu'
    })
    expect(applyCdCommand('cd projects', start())?.cwd).toBe('/home/ubuntu/projects')
    expect(applyCdCommand('cd ..', { cwd: '/var/log', home: '/home/ubuntu', prev: null })?.cwd).toBe(
      '/var'
    )
    expect(applyCdCommand('cd', start())?.cwd).toBe('/home/ubuntu')
    expect(applyCdCommand('cd ~', start())?.cwd).toBe('/home/ubuntu')
    expect(applyCdCommand('cd ~/work/app', start())?.cwd).toBe('/home/ubuntu/work/app')
  })

  it('cd - swaps to the previous directory', () => {
    const state: CwdState = { cwd: '/var/log', home: '/home/ubuntu', prev: '/etc' }
    expect(applyCdCommand('cd -', state)?.cwd).toBe('/etc')
  })

  it('follows command chains after cd', () => {
    expect(applyCdCommand('cd /srv && ls', start())?.cwd).toBe('/srv')
    expect(applyCdCommand('cd "/opt/my app"', start())?.cwd).toBe('/opt/my app')
  })

  it('ignores non-cd commands and dynamic targets instead of guessing', () => {
    expect(applyCdCommand('ls -la', start())).toBeNull()
    expect(applyCdCommand('echo cd /tmp', start())).toBeNull()
    expect(applyCdCommand('cd $(pwd)/x', start())).toBeNull()
    expect(applyCdCommand('cd $SOMEVAR', start())).toBeNull()
    expect(applyCdCommand('cd ~otheruser', start())).toBeNull()
  })

  it('cannot resolve relative cd without a known cwd', () => {
    expect(applyCdCommand('cd foo', { cwd: null, home: null, prev: null })).toBeNull()
  })
})

describe('parseOsc7Payload', () => {
  it('extracts and decodes file:// paths', () => {
    expect(parseOsc7Payload('file://host/var/log')).toBe('/var/log')
    expect(parseOsc7Payload('file://host/home/my%20user')).toBe('/home/my user')
    expect(parseOsc7Payload('http://x/y')).toBeNull()
    expect(parseOsc7Payload('file://hostonly')).toBeNull()
  })
})

describe('createOsc7Watcher', () => {
  it('parses BEL-terminated and ST-terminated reports', () => {
    const seen: string[] = []
    const w = createOsc7Watcher((p) => seen.push(p))
    w.feed('before\x1b]7;file://h/home/ubuntu\x07after')
    w.feed('\x1b]7;file://h/var/log\x1b\\')
    expect(seen).toEqual(['/home/ubuntu', '/var/log'])
  })

  it('handles reports split across chunks', () => {
    const seen: string[] = []
    const w = createOsc7Watcher((p) => seen.push(p))
    const seq = '\x1b]7;file://h/srv/app\x07'
    w.feed(seq.slice(0, 5))
    w.feed(seq.slice(5, 12))
    w.feed(seq.slice(12))
    expect(seen).toEqual(['/srv/app'])
  })
})

describe('hidden setup lines do not leak into terminal output', () => {
  it('suppresses both TMOUT and OSC7 probe echoes', () => {
    const a = createEchoSuppressor(TMOUT_SETUP_LINE)
    const b = createEchoSuppressor(OSC7_PROBE_LINE)
    const stream =
      TMOUT_SETUP_LINE +
      '\r\n' +
      OSC7_PROBE_LINE +
      '\r\n' +
      '\x1b]7;file://host/home/ubuntu\x07' +
      'user@box:~$ '
    const out = b.feed(a.feed(stream))
    expect(out).toBe('\x1b]7;file://host/home/ubuntu\x07user@box:~$ ')
    expect(out).not.toContain(TMOUT_SETUP_LINE)
    expect(out).not.toContain(OSC7_PROBE_LINE)
  })
})
