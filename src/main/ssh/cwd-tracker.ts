/**
 * Tracks the remote shell's current working directory.
 *
 * Two sources feed it:
 *   1. `cd` commands typed into the terminal (parsed from the input keystrokes
 *      we already reconstruct for completion).
 *   2. OSC 7 escape sequences emitted by shell integrations
 *      (`ESC ] 7 ; file://host/path BEL`). When present this is authoritative.
 *
 * Best-effort by design: anything too dynamic to resolve (command substitution,
 * globbing, `$VAR` other than $HOME) leaves the last known directory unchanged
 * rather than guessing wrong.
 */
import { posix } from 'node:path'

export interface CwdState {
  cwd: string | null
  home: string | null
  prev: string | null
}

/** Splits the first simple command, stopping at unquoted ;, &&, ||, |. */
function splitCommand(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === ';' || ch === '|') break
    if (ch === '&' && line[i + 1] === '&') break
    if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur)
        cur = ''
      }
      continue
    }
    cur += ch
  }
  if (cur) out.push(cur)
  return out
}

/**
 * Applies a command line to the state. Returns the updated state when the
 * line is a `cd` we could resolve, otherwise null (not a cd / unknown).
 */
export function applyCdCommand(
  line: string,
  state: CwdState
): { cwd: string; prev: string | null } | null {
  const words = splitCommand(line.trim())
  if (words[0] !== 'cd') return null
  const rawTarget = words[1]
  if (rawTarget && (rawTarget.includes('$(') || rawTarget.includes('`'))) return null

  const expandHome = (t: string): string | null => {
    if (t === '~' || t === '~/' || t === '$HOME' || t === '${HOME}') return state.home
    if (t.startsWith('~/') || t.startsWith('$HOME/') || t.startsWith('${HOME}/')) {
      if (!state.home) return null
      const rest = t.startsWith('~/') ? t.slice(2) : t.slice(t.indexOf('/') + 1)
      return posix.normalize(posix.join(state.home, rest))
    }
    if (t.startsWith('~')) return null // ~user: unknown home
    return null
  }

  let next: string | null = null
  if (!rawTarget) {
    next = state.home
  } else if (rawTarget === '-') {
    next = state.prev
  } else {
    const expanded = expandHome(rawTarget)
    if (expanded !== null) {
      next = expanded
    } else if (/[$`*?[\]]/.test(rawTarget)) {
      // Variable other than $HOME, command substitution or globbing: unknown.
      next = null
    } else if (rawTarget.startsWith('/')) {
      next = posix.normalize(rawTarget)
    } else if (!rawTarget.startsWith('~')) {
      const base = state.cwd ?? state.home
      if (base) next = posix.normalize(posix.join(base, rawTarget))
    }
  }

  if (!next || !next.startsWith('/')) return null
  return { cwd: next, prev: state.cwd ?? state.prev }
}

/** Extracts the decoded path from an OSC 7 payload ("file://host/path"). */
export function parseOsc7Payload(payload: string): string | null {
  if (!payload.startsWith('file://')) return null
  const rest = payload.slice('file://'.length)
  const slash = rest.indexOf('/')
  if (slash === -1) return null
  const rawPath = rest.slice(slash)
  try {
    return decodeURIComponent(rawPath)
  } catch {
    return rawPath
  }
}

/**
 * Streaming OSC 7 watcher: sequences can be split across output chunks.
 * Calls `onCwd` for each complete sequence and never emits anything itself.
 */
export function createOsc7Watcher(onCwd: (path: string) => void): { feed(text: string): void } {
  let buf = ''
  return {
    feed(text: string): void {
      buf += text
      for (;;) {
        const start = buf.indexOf('\x1b]7;')
        if (start === -1) {
          // Keep only a possible start of a sequence split across chunks.
          const esc = buf.lastIndexOf('\x1b')
          buf = esc !== -1 && buf.length - esc <= 4 ? buf.slice(esc) : ''
          return
        }
        const bodyStart = start + 4
        const bel = buf.indexOf('\x07', bodyStart)
        const st = buf.indexOf('\x1b\\', bodyStart)
        let end = -1
        let skip = 0
        if (bel !== -1 && (st === -1 || bel < st)) {
          end = bel
          skip = 1
        } else if (st !== -1) {
          end = st
          skip = 2
        }
        if (end === -1) {
          // Incomplete sequence: keep from its start until more data arrives.
          buf = buf.slice(start)
          if (buf.length > 8192) buf = ''
          return
        }
        const path = parseOsc7Payload(buf.slice(bodyStart, end))
        if (path) onCwd(path)
        buf = buf.slice(end + skip)
      }
    }
  }
}
