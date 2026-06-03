import { writeFileSync, renameSync, openSync, fsyncSync, closeSync, unlinkSync } from 'fs'
import { dirname, basename, join } from 'path'

/**
 * Crash-safe file write: write to a temp file IN THE SAME DIRECTORY (so the rename is atomic on the
 * same filesystem), fsync the temp file's bytes to stable storage, then rename it over the target.
 * A crash mid-write can therefore only leave a stray temp file — the real file is either the old
 * complete contents or the new complete contents, never a half-written blob. This matters for
 * config.json and the secret blob, where a partial write would otherwise lose ALL OAuth tokens.
 */
export function atomicWriteFileSync(file: string, data: string): void {
  const dir = dirname(file)
  const tmp = join(dir, `.${basename(file)}.${process.pid}.${Date.now()}.tmp`)
  let fd: number | null = null
  try {
    writeFileSync(tmp, data, 'utf8')
    // Flush the temp file's contents to disk before the rename so the rename can't expose an
    // empty/partial file after a power loss.
    fd = openSync(tmp, 'r')
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(tmp, file)
  } catch (e) {
    // Best-effort cleanup of the temp file so failures don't litter the directory.
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // ignore
      }
    }
    try {
      unlinkSync(tmp)
    } catch {
      // ignore — temp may not exist
    }
    throw e
  }
}
