# iRacing .ibt → Primus Telemetry Converter — Design Spec

**Date:** 2026-05-23
**Project:** Primus Systems — single-file iRacing setup tool + telemetry viewer
**Feature:** An offline converter that turns an iRacing `.ibt` telemetry file into the `primus-telemetry-v1` JSON that the Telemetry viewer reads. This is "the logger," v1: an offline file converter (a live recorder is a later cycle).

---

## 1. Goal

Let a user drag an `.ibt` file (from `Documents\iRacing\telemetry`) onto a Windows `.bat`, and get a `primus-telemetry-v1` `.json` written next to it — the **fastest lap** by default — ready to drop into the Primus Telemetry view. The tool also prints the session's lap list so the user can re-run to export a specific lap.

This closes the loop opened by the viewer: viewer reads the contract; converter produces it from real data.

---

## 2. Architecture (decided)

```
your-session.ibt  (iRacing binary telemetry)
   │  drag onto convert-ibt.bat   (or: node cli.js path.ibt [lapNumber])
   ▼
scripts/telemetry/ibt.js      parseIbt(buffer) → { tickRate, vars, sessionYaml, recordCount, getVar(name) }
scripts/telemetry/convert.js  convert(buffer, {lap}) → { json, suggestedName, laps:[{lap,timeSec,timeStr,complete}], chosenLap }
scripts/telemetry/cli.js      reads argv, writes <name>.json next to the .ibt, prints the lap table
   ▼
ferrari296gt3-spa-lap5.json   →  drop into Primus Telemetry view
```

- **Pure parser, pure converter, thin CLI.** `ibt.js` knows the binary format and nothing about Primus. `convert.js` knows the Primus contract and the channel mapping, and depends on `ibt.js`. `cli.js` does file I/O + console output only. Each is independently testable.
- **Node only, zero dependencies** (`node:fs`, `node:test`, Buffer). Consistent with the rest of the repo (reports scripts are also dep-free).
- **TDD against a synthetic `.ibt`.** Tests build a minimal but format-correct `.ibt` buffer in memory (a `makeFakeIbt()` helper) and assert the parser/converter recover it — so the binary logic is verified without needing a real iRacing file.

---

## 3. The `.ibt` binary format (what the parser implements)

All integers little-endian. Offsets are absolute from file start unless noted.

**Main header (112 bytes):**
| offset | field | type |
|---|---|---|
| 8  | tickRate | int |
| 16 | sessionInfoLen | int |
| 20 | sessionInfoOffset | int |
| 24 | numVars | int |
| 28 | varHeaderOffset | int |
| 36 | bufLen | int |
| 48 | varBuf[0].tickCount | int |
| 52 | varBuf[0].bufOffset | int (start of sample data) |

**Disk sub-header (32 bytes, at offset 112):** `sessionRecordCount` (int) at offset **140** (= number of sample rows). Fallback if zero: `(fileSize - bufOffset) / bufLen`.

**Var headers (`numVars` × 144 bytes, at `varHeaderOffset`):**
| offset in entry | field |
|---|---|
| 0  | type (int) |
| 4  | offset (int, within a sample row) |
| 8  | count (int, array length; scalars = 1) |
| 16 | name (char[32], NUL-padded) |
| 112 | unit (char[32]) |

**Var types → byte size:** char(0)=1, bool(1)=1, int(2)=4, bitField(3)=4, float(4)=4, double(5)=8.

**Reading var `v` at record `i`:** read at `bufOffset + i*bufLen + v.offset` using `v.type`. `getVar(name)` returns a flat array of length `recordCount` (first element if `count>1`).

**Session info:** a YAML string of length `sessionInfoLen` at `sessionInfoOffset` (latin1/utf8). Not fully parsed — we extract a few fields by regex (§5).

---

## 4. Channel mapping (.ibt var → Primus channel)

| Primus | .ibt var | conversion |
|---|---|---|
| `axis.dist` | `LapDist` | metres, as-is |
| `axis.time` | `SessionTime` | seconds, made relative to lap start |
| `speed` | `Speed` | m/s × 3.6 → kph |
| `throttle` | `Throttle` | 0–1 as-is |
| `brake` | `Brake` | 0–1 as-is |
| `gear` | `Gear` | int as-is |
| `latG` | `LatAccel` | ÷ 9.81 → g |
| `longG` | `LongAccel` | ÷ 9.81 → g |
| `tyreTemp.LF/RF/LR/RR` | `LFtempCM`/`RFtempCM`/`LRtempCM`/`RRtempCM` | °C as-is |
| `lat` / `lon` | `Lat` / `Lon` | degrees (carried, not drawn) |
| *(tyreLoad)* | — | **omitted** — not in standard `.ibt`; the toggle simply won't appear |

Each channel is emitted **only if its source var exists** in the file. Values are rounded (speed/temps to integer, throttle/brake/g to 2–3 dp) to keep files small.

---

## 5. Lap splitting, selection, lap time

- **Split by the `Lap` var.** A new lap begins when `Lap` increments. Samples with the same `Lap` value form one lap's slice.
- **Lap duration** for lap N = `SessionTime` at the first sample of lap N+1 − `SessionTime` at the first sample of lap N (line-to-line). The final lap (no successor) is treated as **incomplete** (no reliable end), as is lap 0 / any out-lap before the first full lap.
- **Fastest lap** = the complete lap with the smallest duration. This is the default output.
- **`lap` argument** (optional) overrides selection to that exact lap number.
- **Lap table** (printed by CLI): every lap with its number, duration (`m:ss.mmm` or "—" if incomplete), and a marker on the fastest.

**Meta from session YAML (regex extraction):**
- `track` ← `TrackDisplayName:` (fallback `TrackName:`).
- driver: read `DriverCarIdx:` then find that driver's `UserName:` and `CarScreenName:` in the `Drivers:` list (fallbacks: first driver, or "Unknown").
- `car` ← that driver's `CarScreenName:`.

---

## 6. CLI behaviour & output

- **Invocation:** `node scripts/telemetry/cli.js <file.ibt> [lapNumber]`. `convert-ibt.bat` forwards its dropped-file argument(s): `node "%~dp0scripts\telemetry\cli.js" %*` then `pause`.
- **Output file** written next to the input: `<carSlug>-<trackSlug>-lap<N>.json` (slugs = lowercased, non-alphanumerics → nothing/hyphen). Collisions overwrite.
- **Console:** prints the lap table, which lap was written, and the output path. On error (not an `.ibt`, no complete laps, unreadable) prints a clear message and exits non-zero.
- **No network, no telemetry-folder watching** in v1.

---

## 7. Testing

- `ibt.test.js`: `makeFakeIbt()` builds a buffer with 3–4 vars (e.g. `Lap`,`LapDist`,`Speed`,`SessionTime`) and several records; asserts `parseIbt` returns correct `tickRate`, var metadata, `recordCount`, and `getVar()` arrays; asserts a non-`.ibt` buffer throws.
- `convert.test.js`: feeds a synthetic multi-lap buffer (varying `Lap`/`SessionTime`/`Speed`); asserts lap split count, fastest-lap selection, duration math, unit conversion (m/s→kph, m/s²→g), channel presence (and `tyreLoad` absence), and that the lap argument overrides selection. Session-YAML extraction tested on a small embedded YAML snippet.
- Wire `package.json` test script to `scripts/**/*.test.js` so both reports and telemetry tests run.

---

## 8. Out of scope (v1) / future

- **Live recorder** (read iRacing shared memory in real time) — separate cycle.
- **Telemetry-folder watcher** / auto-convert on new `.ibt`.
- **Tyre load** (would need a model or a non-standard channel).
- **GPS map** from lat/lon (viewer-side, already deferred).
- A full YAML parser (regex extraction is sufficient for the few meta fields).

---

## 9. Key risks

1. **Var name differences across content** — some cars/builds may name tyre-temp vars differently; mapping is best-effort and channels are emitted only when present, so a missing var degrades gracefully (its row/toggle just won't show).
2. **Binary layout assumptions** — mitigated by reading all offsets from the header (not hard-coding) and by the synthetic-fixture tests.
3. **Lap-time accuracy** — line-to-line `SessionTime` differs negligibly from iRacing's official lap time; good enough for trace context. If `LapLastLapTime` is present it can be used as a cross-check later.
