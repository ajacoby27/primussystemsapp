// scripts/desktop/class-names.js
// Map iRacing's CarClassShortName (sometimes a friendly abbreviation,
// sometimes a code like "IMSA23" or "DALLARA P217") to what drivers
// actually call the class. Used by the live bridge when building the
// roster — the standings widget renders className directly.
//
// Grow the table over time as new classes turn up.

export const CLASS_NAME_MAP = {
  'IMSA23': 'GT3',
  'IMSAGT3': 'GT3',
  'IMSAGTD': 'GT3',
  'DALLARA P217': 'LMP2',
  'LMP3': 'LMP3',
  'GTP': 'GTP',
};

export function normalizeClassName(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (CLASS_NAME_MAP[trimmed]) return CLASS_NAME_MAP[trimmed];
  const upper = trimmed.toUpperCase();
  // Pattern fallbacks for class variants we haven't explicitly mapped.
  // GTP / LMDh sit higher than LMP because of the LMDh = GTP overlap.
  if (upper.includes('LMDH')) return 'GTP';
  if (upper.includes('GTP'))  return 'GTP';
  if (upper.includes('LMP2') || upper.includes('P217')) return 'LMP2';
  if (upper.includes('LMP1')) return 'LMP1';
  if (upper.includes('LMP3')) return 'LMP3';
  if (upper.includes('GT3'))  return 'GT3';
  if (upper.includes('GT4'))  return 'GT4';
  if (upper.includes('GTE'))  return 'GTE';
  if (upper.includes('TCR'))  return 'TCR';
  return trimmed;
}
