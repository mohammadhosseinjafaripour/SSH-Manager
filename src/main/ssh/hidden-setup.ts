/**
 * Hidden login setup command.
 *
 * At shell open we type one command to defeat profile-level idle logouts
 * (TMOUT, autologout, bash's TMOUT=600):
 *
 *   TMOUT=0; unset TMOUT 2>/dev/null; export TMOUT=0
 *
 * The PTY echoes that line back, so without filtering it would appear at the
 * top of every session before the prompt. This module removes that echoed
 * copy from the output stream once, chunk-safely, before it reaches xterm.
 * If the server has echo disabled the echo never appears and nothing is
 * removed.
 */

export const TMOUT_SETUP_LINE = 'TMOUT=0; unset TMOUT 2>/dev/null; export TMOUT=0'

/**
 * Emits an OSC 7 working-directory report once at login so the app knows the
 * shell's starting directory even without a shell integration. Uses PDW (PWD)
 * which every POSIX shell exports; the echo is suppressed like the TMOUT line.
 */
export const OSC7_PROBE_LINE = `printf '\\033]7;file://%s%s\\007' "$HOSTNAME" "$PWD"`

function skipAnsi(raw: string, i: number): number {
  const next = raw[i + 1]
  if (next === '[') {
    // CSI: parameters/intermediates then a final byte in @-~
    let j = i + 2
    while (j < raw.length) {
      const code = raw.charCodeAt(j)
      if (code >= 0x40 && code <= 0x7e) return j + 1
      j++
    }
    return raw.length
  }
  if (next === ']') {
    // OSC: terminated by BEL or ST (ESC \)
    let j = i + 2
    while (j < raw.length) {
      if (raw[j] === '\x07') return j + 1
      if (raw[j] === '\x1b' && raw[j + 1] === '\\') return j + 2
      j++
    }
    return raw.length
  }
  // Two-byte escape sequence.
  return Math.min(i + 2, raw.length)
}

/**
 * Builds a normalized view of `raw` with line breaks and ANSI escape
 * sequences removed, plus a map from normalized index to raw index. Shells
 * with line editors (bash readline, zsh zle with syntax highlighting) can
 * wrap the echo or sprinkle escape codes through it; matching on the
 * normalized text finds the echo anyway.
 */
function normalize(raw: string): { norm: string; map: number[] } {
  let norm = ''
  const map: number[] = []
  let i = 0
  while (i < raw.length) {
    const c = raw[i]
    if (c === '\r' || c === '\n') {
      i++
      continue
    }
    if (c === '\x1b') {
      i = skipAnsi(raw, i)
      continue
    }
    norm += c
    map.push(i)
    i++
  }
  return { norm, map }
}

/**
 * Streaming suppressor for the one-time echo of `expected`.
 *
 * `feed` returns text safe to emit: everything before the echo is passed
 * through immediately, as soon as it cannot be the start of the echo. Once
 * the echo is found it is removed (with the one Enter line break that
 * follows it) and every later chunk passes through untouched.
 */
export function createEchoSuppressor(expected: string): { feed(chunk: string): string } {
  let buffer = ''
  let done = false
  // After the echo is removed, drop the one line break the PTY echoed for
  // Enter. It can arrive in a later chunk than the echo itself, including
  // split between CR and LF.
  let pendingBreak = false
  let pendingCR = false

  function consumeAfterMatch(chunk: string): string {
    if (!pendingBreak) return chunk
    if (!chunk) return ''
    if (pendingCR) {
      pendingCR = false
      pendingBreak = false
      return chunk[0] === '\n' ? chunk.slice(1) : chunk
    }
    if (chunk[0] === '\r') {
      if (chunk.length === 1) {
        pendingCR = true
        return ''
      }
      pendingBreak = false
      return chunk.slice(chunk[1] === '\n' ? 2 : 1)
    }
    if (chunk[0] === '\n') {
      pendingBreak = false
      return chunk.slice(1)
    }
    pendingBreak = false
    return chunk
  }

  return {
    feed(chunk: string): string {
      if (done) return consumeAfterMatch(chunk)
      if (!chunk) return ''
      buffer += chunk

      const { norm, map } = normalize(buffer)
      const idx = norm.indexOf(expected)
      if (idx !== -1) {
        const start = map[idx]
        const end = map[idx + expected.length - 1] + 1
        const prefix = buffer.slice(0, start)
        const tail = buffer.slice(end)
        buffer = ''
        done = true
        pendingBreak = true
        return prefix + consumeAfterMatch(tail)
      }

      // Pass through everything that cannot be the beginning of the echo.
      // Keep the longest suffix of the normalized text that is a prefix of
      // the expected line (newlines/escapes ignored).
      let suffixLen = 0
      for (let len = Math.min(norm.length, expected.length); len > 0; len--) {
        if (norm.endsWith(expected.slice(0, len))) {
          suffixLen = len
          break
        }
      }
      if (suffixLen === 0) {
        const out = buffer
        buffer = ''
        return out
      }
      const rawStart = map[norm.length - suffixLen]
      const out = buffer.slice(0, rawStart)
      buffer = buffer.slice(rawStart)
      return out
    }
  }
}
