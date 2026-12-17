import type { RemoteEntry } from '@shared/types'

/**
 * A symlink whose target is a directory behaves like a folder in the files
 * panel: it sorts with folders, opens on double-click/Enter, and shows a
 * folder icon. A symlink to a file stays a file.
 */
export function isDirEntry(entry: Pick<RemoteEntry, 'kind' | 'linkTarget'>): boolean {
  return entry.kind === 'dir' || (entry.kind === 'link' && entry.linkTarget === 'dir')
}

/**
 * Kind passed to SFTP delete/download. A symlink must be unlinked as a link,
 * never traversed as a directory — otherwise deleting a symlink-to-dir would
 * recursively delete the target's contents.
 */
export function sftpKind(entry: Pick<RemoteEntry, 'kind'>): RemoteEntry['kind'] {
  return entry.kind === 'dir' ? 'dir' : 'file'
}
