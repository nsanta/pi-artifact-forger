// Atomic file writes: a reader never sees a half-written artifact or template.
import { chmodSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";

/**
 * Writes `data` (string or Buffer) to `path` through a temporary file in the
 * same directory and a rename. The previous file's mode is kept when it
 * exists; on any failure the temporary file is removed and nothing is
 * replaced.
 */
export function writeFileAtomic(path, data, encoding) {
  let mode = null;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    /* new file: the default mode applies */
  }
  const tmp = path + ".tmp-" + process.pid + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  try {
    writeFileSync(tmp, data, { flag: "wx", mode: 0o666, ...(encoding ? { encoding } : {}) });
    if (mode !== null) chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* the temporary file was never created or is already gone */
    }
    throw error;
  }
}
