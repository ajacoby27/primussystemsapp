import { test } from 'node:test';
import assert from 'node:assert';
import { normalizeClassName, CLASS_NAME_MAP, resolveClassColor, CLASS_COLOR_MAP } from './class-names.js';

test('explicit lookup: IMSA23 -> GT3', () => {
  assert.strictEqual(normalizeClassName('IMSA23'), 'GT3');
});

test('explicit lookup: DALLARA P217 -> LMP2', () => {
  assert.strictEqual(normalizeClassName('DALLARA P217'), 'LMP2');
});

test('explicit lookup: GTP stays GTP', () => {
  assert.strictEqual(normalizeClassName('GTP'), 'GTP');
});

test('pattern fallback recognises LMP1 / LMP2 / LMP3', () => {
  assert.strictEqual(normalizeClassName('Acura ARX-05 LMP2'), 'LMP2');
  assert.strictEqual(normalizeClassName('Porsche 919 LMP1 Hybrid'), 'LMP1');
  assert.strictEqual(normalizeClassName('Ligier JS P320 LMP3'), 'LMP3');
});

test('pattern fallback recognises GT3 / GT4 / GTE', () => {
  assert.strictEqual(normalizeClassName('GT3 Class'), 'GT3');
  assert.strictEqual(normalizeClassName('MFG GT4'), 'GT4');
  assert.strictEqual(normalizeClassName('GTE Pro'), 'GTE');
});

test('LMDh maps to GTP (same prototype class in iRacing)', () => {
  assert.strictEqual(normalizeClassName('Acura ARX-06 LMDh'), 'GTP');
});

test('pattern matching is case-insensitive', () => {
  assert.strictEqual(normalizeClassName('imsa gt3 class'), 'GT3');
});

test('unknown class name passes through verbatim', () => {
  assert.strictEqual(normalizeClassName('Porsche Cup'), 'Porsche Cup');
});

test('empty / non-string input returns empty', () => {
  assert.strictEqual(normalizeClassName(''), '');
  assert.strictEqual(normalizeClassName('   '), '');
  assert.strictEqual(normalizeClassName(null), '');
  assert.strictEqual(normalizeClassName(undefined), '');
  assert.strictEqual(normalizeClassName(42), '');
});

test('whitespace around a known key still matches', () => {
  assert.strictEqual(normalizeClassName('  IMSA23  '), 'GT3');
});

test('CLASS_NAME_MAP is non-empty so the explicit lookup actually exists', () => {
  assert.ok(Object.keys(CLASS_NAME_MAP).length > 0);
});

test('resolveClassColor: GT3 is red, GTP amber, LMP2 blue (IMSA canon)', () => {
  assert.strictEqual(resolveClassColor('GT3', '#000000'), CLASS_COLOR_MAP.GT3);
  assert.strictEqual(resolveClassColor('GTP', '#000000'), CLASS_COLOR_MAP.GTP);
  assert.strictEqual(resolveClassColor('LMP2', '#000000'), CLASS_COLOR_MAP.LMP2);
});

test('resolveClassColor: unknown class falls back to the iRacing color', () => {
  assert.strictEqual(resolveClassColor('Porsche Cup', '#123abc'), '#123abc');
});

test('resolveClassColor: no fallback returns grey', () => {
  assert.strictEqual(resolveClassColor('Porsche Cup', ''), '#888');
  assert.strictEqual(resolveClassColor('Porsche Cup', null), '#888');
});
