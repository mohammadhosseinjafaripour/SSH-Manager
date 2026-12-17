import { describe, expect, it } from 'vitest'
import { pathCompletionContext } from '../shared/completion'
import { resolveAgentPath } from '../src/main/ssh/auth'
import { isDirEntry, sftpKind } from '../shared/entry-kind'

describe('pathCompletionContext', () => {
  it('returns the directory and kind for a path-taking command', () => {
    expect(pathCompletionContext('cat ./app')).toEqual({ pathDir: './', pathKind: 'files' })
    expect(pathCompletionContext('cat ')).toEqual({ pathDir: '.', pathKind: 'files' })
    expect(pathCompletionContext('cd lo')).toEqual({ pathDir: '.', pathKind: 'dirs' })
    expect(pathCompletionContext('cd /var/lo')).toEqual({ pathDir: '/var/', pathKind: 'dirs' })
  })

  it('returns null for command names, flags and subcommands', () => {
    expect(pathCompletionContext('ngi')).toBeNull()
    expect(pathCompletionContext('ls -l')).toBeNull()
    expect(pathCompletionContext('git st')).toBeNull()
    expect(pathCompletionContext('')).toBeNull()
  })

  it('recognises path-like first tokens and dot/absolute prefixes', () => {
    expect(pathCompletionContext('./scr')).toEqual({ pathDir: './', pathKind: 'files' })
    expect(pathCompletionContext('/etc/hos')).toEqual({ pathDir: '/etc/', pathKind: 'files' })
    expect(pathCompletionContext('ls ~/')).toEqual({ pathDir: '~/', pathKind: 'files' })
  })
})

describe('resolveAgentPath', () => {
  it('prefers an explicit SSH_AUTH_SOCK anywhere', () => {
    expect(resolveAgentPath({ SSH_AUTH_SOCK: '/tmp/agent.sock' }, 'linux')).toBe('/tmp/agent.sock')
    expect(resolveAgentPath({ SSH_AUTH_SOCK: '\\\\.\\pipe\\custom' }, 'win32')).toBe(
      '\\\\.\\pipe\\custom'
    )
  })

  it('falls back to the Windows OpenSSH pipe on win32', () => {
    expect(resolveAgentPath({}, 'win32')).toBe('\\\\.\\pipe\\openssh-ssh-agent')
  })

  it('returns undefined on Unix without a socket', () => {
    expect(resolveAgentPath({}, 'linux')).toBeUndefined()
  })
})

describe('files panel entry kind helpers', () => {
  it('a symlink to a directory counts as a directory', () => {
    expect(isDirEntry({ kind: 'link', linkTarget: 'dir' })).toBe(true)
    expect(isDirEntry({ kind: 'link', linkTarget: 'file' })).toBe(false)
    expect(isDirEntry({ kind: 'dir' })).toBe(true)
    expect(isDirEntry({ kind: 'file' })).toBe(false)
  })

  it('symlinks are never treated as directories for delete/download', () => {
    expect(sftpKind({ kind: 'link' })).toBe('file')
    expect(sftpKind({ kind: 'dir' })).toBe('dir')
    expect(sftpKind({ kind: 'file' })).toBe('file')
  })
})
