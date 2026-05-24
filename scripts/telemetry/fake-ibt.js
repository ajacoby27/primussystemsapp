// scripts/telemetry/fake-ibt.js
// Builds a minimal but format-correct iRacing .ibt buffer in memory, for tests.
// Layout: [header 112][diskSubHeader 32][sessionInfo YAML][varHeaders Nx144][data]
// All integers little-endian. See docs/superpowers/specs/2026-05-23-ibt-converter-design.md.

export const IBT_TYPE = { char: 0, bool: 1, int: 2, bitField: 3, float: 4, double: 5 };
export const TYPE_SIZE = { 0: 1, 1: 1, 2: 4, 3: 4, 4: 4, 5: 8 };

function writeCStr(buf, str, pos, len) {
  const b = Buffer.from(String(str), 'latin1').subarray(0, len - 1);
  b.copy(buf, pos);
  // remainder already zero-filled
}

// vars: [{ name, type, unit?, values: number[] }] — all values arrays same length (recordCount).
// opts: { tickRate=60, sessionYaml='' }
export function makeFakeIbt(vars, opts = {}) {
  const tickRate = opts.tickRate ?? 60;
  const sessionYaml = opts.sessionYaml ?? '';
  const recordCount = vars.length ? vars[0].values.length : 0;

  // Assign each var an offset within a sample row, packed in declaration order.
  let rowLen = 0;
  const laidOut = vars.map((v) => {
    const size = TYPE_SIZE[v.type];
    const o = { ...v, offset: rowLen, size };
    rowLen += size;
    return o;
  });
  const bufLen = rowLen;

  const HEADER = 112, SUBHEADER = 32;
  const yamlBuf = Buffer.from(sessionYaml, 'latin1');
  const sessionInfoOffset = HEADER + SUBHEADER;          // 144
  const sessionInfoLen = yamlBuf.length;
  const varHeaderOffset = sessionInfoOffset + sessionInfoLen;
  const dataOffset = varHeaderOffset + laidOut.length * 144;
  const total = dataOffset + recordCount * bufLen;

  const buf = Buffer.alloc(total);

  // --- main header ---
  buf.writeInt32LE(2, 0);                 // ver
  buf.writeInt32LE(1, 4);                 // status
  buf.writeInt32LE(tickRate, 8);
  buf.writeInt32LE(0, 12);               // sessionInfoUpdate
  buf.writeInt32LE(sessionInfoLen, 16);
  buf.writeInt32LE(sessionInfoOffset, 20);
  buf.writeInt32LE(laidOut.length, 24);  // numVars
  buf.writeInt32LE(varHeaderOffset, 28);
  buf.writeInt32LE(1, 32);               // numBuf
  buf.writeInt32LE(bufLen, 36);
  // varBuf[0] at offset 48: tickCount @48, bufOffset @52
  buf.writeInt32LE(recordCount, 48);
  buf.writeInt32LE(dataOffset, 52);

  // --- disk sub-header (at 112): sessionRecordCount @140 ---
  buf.writeInt32LE(recordCount, 140);

  // --- session info YAML ---
  yamlBuf.copy(buf, sessionInfoOffset);

  // --- var headers ---
  laidOut.forEach((v, idx) => {
    const base = varHeaderOffset + idx * 144;
    buf.writeInt32LE(v.type, base + 0);
    buf.writeInt32LE(v.offset, base + 4);
    buf.writeInt32LE(1, base + 8);                 // count
    writeCStr(buf, v.name, base + 16, 32);         // name
    writeCStr(buf, v.unit ?? '', base + 112, 32);  // unit
  });

  // --- data ---
  for (let i = 0; i < recordCount; i++) {
    laidOut.forEach((v) => {
      const pos = dataOffset + i * bufLen + v.offset;
      const val = v.values[i];
      switch (v.type) {
        case IBT_TYPE.char: buf.writeInt8(val | 0, pos); break;
        case IBT_TYPE.bool: buf.writeUInt8(val ? 1 : 0, pos); break;
        case IBT_TYPE.int:
        case IBT_TYPE.bitField: buf.writeInt32LE(val | 0, pos); break;
        case IBT_TYPE.float: buf.writeFloatLE(val, pos); break;
        case IBT_TYPE.double: buf.writeDoubleLE(val, pos); break;
      }
    });
  }

  return buf;
}
