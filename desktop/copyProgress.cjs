/**
 * Copy of a large file in pieces: the same speed as the system's copy on a
 * fast disk, but it can report progress and be cancelled.
 */
const fs = require('node:fs');

const CHUNK_BYTES = 4 * 1024 * 1024;

async function copyFileWithProgress(source, destination, { onDelta, isCancelled } = {}) {
  const input = await fs.promises.open(source, 'r');
  try {
    const stat = await input.stat();
    // "wx": never truncate an existing destination.
    const output = await fs.promises.open(destination, 'wx');
    let complete = false;
    try {
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, Math.max(1, stat.size)));
      let copied = 0;
      for (;;) {
        if (isCancelled?.()) throw new Error('Cópia cancelada.');
        const { bytesRead } = await input.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        let written = 0;
        while (written < bytesRead) {
          written += (await output.write(buffer, written, bytesRead - written, null)).bytesWritten;
        }
        copied += bytesRead;
        onDelta?.(bytesRead);
      }
      if (copied !== stat.size) throw new Error('O arquivo mudou durante a cópia.');
      await output.utimes(stat.atime, stat.mtime).catch(() => {});
      complete = true;
      return { size: copied, lastModified: Math.floor(stat.mtimeMs) };
    } finally {
      await output.close();
      if (!complete) await fs.promises.rm(destination, { force: true });
    }
  } finally {
    await input.close();
  }
}

module.exports = { copyFileWithProgress };
