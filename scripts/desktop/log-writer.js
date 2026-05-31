// scripts/desktop/log-writer.js
// Append a timestamped line to a log file; rotate to `.log.1` when the
// next write would exceed maxBytes. Single rotated file is kept (cap ~2x).
import fs from 'node:fs';

export const MAX_BYTES = 1_000_000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimestamp(d) {
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

export function appendLine(filePath, stream, message, now = new Date(), maxBytes = MAX_BYTES) {
  const line = `[${formatTimestamp(now)}] [${stream}] ${message}\n`;
  let currentSize = 0;
  try {
    currentSize = fs.statSync(filePath).size;
  } catch (_) {
    currentSize = 0;
  }
  if (currentSize + Buffer.byteLength(line, 'utf8') > maxBytes && currentSize > 0) {
    const rotated = filePath + '.1';
    try { fs.unlinkSync(rotated); } catch (_) {}
    try { fs.renameSync(filePath, rotated); } catch (_) {}
  }
  fs.appendFileSync(filePath, line);
}
