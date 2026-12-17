import { describe, expect, it } from 'vitest'
import {
  TMOUT_SETUP_LINE,
  createEchoSuppressor
} from '../src/main/ssh/hidden-setup'

/**
 * The TMOUT setup line is typed into every shell at login. The PTY echoes it
 * back, so these tests pin that the echoed copy is removed from the output
 * stream and that real output (banner, prompt, later commands) is untouched.
 */
describe('hidden login setup echo suppression', () => {
  it('removes the echoed TMOUT line and its Enter break, keeping the prompt', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    const out = feed(TMOUT_SETUP_LINE + '\r\nubuntu@host:~$ ')
    expect(out).toBe('ubuntu@host:~$ ')
  })

  it('keeps output that arrived before the echo (MOTD/banner)', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    const stream = 'Welcome to Ubuntu\r\nLast login: today\r\n' + TMOUT_SETUP_LINE + '\r\nuser@box:~$ '
    expect(feed(stream)).toBe('Welcome to Ubuntu\r\nLast login: today\r\nuser@box:~$ ')
  })

  it('is chunk-split safe: byte-by-byte feeding produces the same result', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    const stream = 'banner\r\n' + TMOUT_SETUP_LINE + '\r\nprompt$ '
    let out = ''
    for (const ch of stream) out += feed(ch)
    expect(out).toBe('banner\r\nprompt$ ')
  })

  it('removes an echo that a line editor wrapped with newlines or ANSI colors', () => {
    // Simulate bash/zsh echoing with colour SGR codes around the line.
    const colored = '\x1b[32m' + TMOUT_SETUP_LINE + '\x1b[0m'
    const out = createEchoSuppressor(TMOUT_SETUP_LINE).feed(colored + '\r\nprompt$ ')
    // The echo itself is gone; a prompt remains.
    expect(out).toContain('prompt$ ')
    expect(out).not.toContain(TMOUT_SETUP_LINE)
  })

  it('passes everything through when the server never echoes (stty -echo)', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    expect(feed('plain prompt$ ')).toBe('plain prompt$ ')
  })

  it('stops filtering after the one-time echo', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    // Echo removed...
    expect(feed('banner\n' + TMOUT_SETUP_LINE + '\nfirst$ ')).toBe('banner\nfirst$ ')
    // ...and a later occurrence of the same text typed by the user survives.
    const later = 'echo ' + TMOUT_SETUP_LINE + '\r\n' + TMOUT_SETUP_LINE + '\r\n'
    expect(feed(later)).toBe(later)
  })

  it('emits non-matching prefixes without buffering them until the echo end', () => {
    const feed = createEchoSuppressor(TMOUT_SETUP_LINE).feed
    // Ends with the first char of the expected line as a partial match: the
    // preceding text must already be emitted, 'T' may be held, and the rest
    // of the echo completes the match.
    const first = feed('hello T')
    expect(first).toBe('hello ')
    const rest = feed('MOUT=0; unset TMOUT 2>/dev/null; export TMOUT=0\r\n$ ')
    expect(rest).toBe('$ ')
  })
})
