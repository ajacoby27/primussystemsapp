// scripts/telemetry/ibt.js
// Parser for iRacing .ibt disk telemetry files. Pure: knows the binary format,
// nothing about Primus. See docs/superpowers/specs/2026-05-23-ibt-converter-design.md.

const TYPE_SIZE = { 0: 1, 1: 1, 2: 4, 3: 4, 4: 4, 5: 8 };

function readValue(buf, pos, type) {
  switch (type) {
    case 0: return buf.readInt8(pos);        // char
    case 1: return buf.readUInt8(pos);       // bool
    case 2: return buf.readInt32LE(pos);     // int
    case 3: return buf.readUInt32LE(pos);    // bitField
    case 4: return buf.readFloatLE(pos);     // float
    case 5: return buf.readDoubleLE(pos);    // double
    default: return null;
  }
}

function readCStr(buf, pos, len) {
  let end = pos;
  const stop = pos + len;
  while (end < stop && buf[end] !== 0) end++;
  return buf.toString('latin1', pos, end);
}

// parseIbt(Buffer) -> { tickRate, recordCount, sessionYaml, vars:{name:{type,offset,count,unit}}, getVar(name) }
export function parseIbt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 144) {
    throw new Error('Not a valid .ibt file (too small).');
  }
  const tickRate = buf.readInt32LE(8);
  const sessionInfoLen = buf.readInt32LE(16);
  const sessionInfoOffset = buf.readInt32LE(20);
  const numVars = buf.readInt32LE(24);
  const varHeaderOffset = buf.readInt32LE(28);
  const bufLen = buf.readInt32LE(36);
  const bufOffset = buf.readInt32LE(52);     // varBuf[0].bufOffset

  // Sanity-check the header reads — guards against arbitrary files.
  const plausible =
    numVars > 0 && numVars < 10000 &&
    bufLen > 0 && bufLen < 1e6 &&
    varHeaderOffset > 0 && varHeaderOffset + numVars * 144 <= buf.length &&
    bufOffset > 0 && bufOffset <= buf.length &&
    sessionInfoOffset >= 0 && sessionInfoOffset + Math.max(0, sessionInfoLen) <= buf.length;
  if (!plausible) throw new Error('Not a valid .ibt file (header out of range).');

  // Record count: prefer the disk sub-header value, fall back to computed.
  let recordCount = buf.readInt32LE(140);
  const computed = bufLen > 0 ? Math.floor((buf.length - bufOffset) / bufLen) : 0;
  if (!(recordCount > 0) || recordCount > computed) recordCount = computed;

  const vars = {};
  for (let i = 0; i < numVars; i++) {
    const base = varHeaderOffset + i * 144;
    const type = buf.readInt32LE(base + 0);
    const offset = buf.readInt32LE(base + 4);
    const count = buf.readInt32LE(base + 8);
    const name = readCStr(buf, base + 16, 32);
    const unit = readCStr(buf, base + 112, 32);
    if (name) vars[name] = { type, offset, count, unit };
  }

  const sessionYaml = sessionInfoLen > 0
    ? readCStr(buf, sessionInfoOffset, sessionInfoLen)
    : '';

  function getVar(name) {
    const h = vars[name];
    if (!h || !(TYPE_SIZE[h.type] >= 1)) return null;
    const out = new Array(recordCount);
    for (let i = 0; i < recordCount; i++) {
      out[i] = readValue(buf, bufOffset + i * bufLen + h.offset, h.type);
    }
    return out;
  }

  return { tickRate, recordCount, sessionYaml, vars, getVar };
}
