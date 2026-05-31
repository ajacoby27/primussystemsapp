import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendLine } from './log-writer.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'primus-logwriter-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('appendLine creates the file if missing and writes a prefixed line', () => {
  const f = path.join(tmp, 'a.log');
  appendLine(f, 'stdout', 'hello', new Date('2026-05-30T12:34:56'));
  const contents = fs.readFileSync(f, 'utf8');
  assert.match(contents, /^\[2026-05-30 12:34:56\] \[stdout\] hello\n$/);
});

test('appendLine appends without overwriting existing content', () => {
  const f = path.join(tmp, 'a.log');
  appendLine(f, 'stdout', 'one', new Date('2026-05-30T12:00:00'));
  appendLine(f, 'stderr', 'two', new Date('2026-05-30T12:00:01'));
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 2);
  assert.match(lines[0], /\[stdout\] one$/);
  assert.match(lines[1], /\[stderr\] two$/);
});

test('appendLine rotates when next write would exceed maxBytes', () => {
  const f = path.join(tmp, 'a.log');
  const SMALL = 50;
  appendLine(f, 'stdout', 'A'.repeat(20), new Date('2026-05-30T12:00:00'), SMALL);
  appendLine(f, 'stdout', 'B'.repeat(20), new Date('2026-05-30T12:00:01'), SMALL);
  const main = fs.readFileSync(f, 'utf8');
  const rotated = fs.readFileSync(f + '.1', 'utf8');
  assert.match(main, /B{20}/);
  assert.match(rotated, /A{20}/);
});

test('rotation overwrites an existing .log.1', () => {
  const f = path.join(tmp, 'a.log');
  const SMALL = 50;
  fs.writeFileSync(f + '.1', 'old');
  appendLine(f, 'stdout', 'A'.repeat(20), new Date('2026-05-30T12:00:00'), SMALL);
  appendLine(f, 'stdout', 'B'.repeat(20), new Date('2026-05-30T12:00:01'), SMALL);
  const rotated = fs.readFileSync(f + '.1', 'utf8');
  assert.ok(!rotated.includes('old'), 'expected old .1 contents to be overwritten');
});
