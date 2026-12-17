import { existsSync } from 'node:fs'
import { platform } from 'node:os'
import type { ConnectConfig } from 'ssh2'
import type { ServerEntry } from '@shared/types'

/**
 * Resolves the SSH agent path for the current platform.
 *
 * - Explicit SSH_AUTH_SOCK wins (OpenSSH on Unix, Git Bash/Cygwin on Windows).
 * - Windows: OpenSSH's agent listens on the named pipe
 *   `\\.\pipe\openssh-ssh-agent`; ssh2 also accepts the literal `pageant`
 *   to talk to PuTTY's Pageant.
 * - Unix: the conventional ssh-agent socket as a fallback.
 *
 * Returning undefined when nothing is available lets ssh2 surface a clear
 * auth failure instead of spawning a Pageant helper with no agent running.
 */
export function resolveAgentPath(
  env: Record<string, string | undefined> = process.env,
  plat: NodeJS.Platform = platform()
): string | undefined {
  const sock = env.SSH_AUTH_SOCK
  if (sock) return sock

  if (plat === 'win32') {
    // Named pipes can't be checked with existsSync reliably, so use the
    // built-in OpenSSH agent pipe as the Windows default.
    return '\\\\.\\pipe\\openssh-ssh-agent'
  }

  const unixSock = env.XDG_RUNTIME_DIR
    ? `${env.XDG_RUNTIME_DIR}/ssh-agent.socket`
    : undefined
  if (unixSock && existsSync(unixSock)) return unixSock
  return undefined
}

/**
 * Builds the authentication half of an ssh2 connect config from a stored
 * server. Shared by the terminal, SFTP and "test connection" paths so all
 * three behave identically.
 *
 * Never log or return this object — it carries secrets.
 */
export function authConfig(
  server: ServerEntry,
  env: Record<string, string | undefined> = process.env
): Partial<ConnectConfig> {
  switch (server.authMethod) {
    case 'key': {
      if (!server.keyAuth?.privateKey) {
        throw new Error('invalid-input:no private key stored for this server')
      }
      return {
        privateKey: server.keyAuth.privateKey,
        ...(server.keyAuth.passphrase ? { passphrase: server.keyAuth.passphrase } : {})
      }
    }
    case 'agent': {
      const agent = resolveAgentPath(env)
      if (!agent) {
        throw new Error(
          'invalid-input:no SSH agent found — start ssh-agent or set SSH_AUTH_SOCK'
        )
      }
      return { agent }
    }
    case 'password':
    default:
      return { password: server.password }
  }
}

/** True when the server has the credentials its auth method needs. */
export function hasCredentials(server: ServerEntry): boolean {
  switch (server.authMethod) {
    case 'key':
      return !!server.keyAuth?.privateKey
    case 'agent':
      return true
    default:
      return !!server.password
  }
}

/**
 * Validates a pasted private key before saving. Accepts PEM ("BEGIN ... PRIVATE
 * KEY") and OpenSSH format ("BEGIN OPENSSH PRIVATE KEY"). Rejecting garbage
 * here gives a clear error instead of an obscure handshake failure later.
 */
export function looksLikePrivateKey(text: string): boolean {
  const t = text.trim()
  if (t.length < 100) return false
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t) && /-----END [A-Z ]*PRIVATE KEY-----/.test(t)
}

export function privateKeyKind(text: string): string | null {
  const m = text.match(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----/)
  return m ? m[1] : null
}
