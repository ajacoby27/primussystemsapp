// scripts/desktop/standings-core.js
// Pure helpers for the Standings widget. No Electron, no I/O, no IPC —
// just row-selection, iRating math, and SoF math. Consumed by
// widgets/standings.html (inline copy) and unit-tested.

export function pickStandingsRows(cars, myCarIdx, leaderCount = 3, neighborCount = 3) {
  const valid = cars.filter((c) => typeof c.pos === 'number' && c.pos > 0);
  if (!valid.length) return [];
  valid.sort((a, b) => a.pos - b.pos);

  const me = valid.find((c) => c.idx === myCarIdx);
  if (!me) {
    return valid.slice(0, leaderCount).map((c) => ({
      idx: c.idx, pos: c.pos, where: 'leader',
      gapToLeader: c.f2Time || 0, lastLap: c.lastLap || 0, separator: false,
    }));
  }

  const picked = new Map();
  for (const c of valid.slice(0, leaderCount)) picked.set(c.idx, c);
  const myIndex = valid.indexOf(me);
  const aheadStart = Math.max(0, myIndex - neighborCount);
  for (let i = aheadStart; i <= myIndex; i++) picked.set(valid[i].idx, valid[i]);
  const behindEnd = Math.min(valid.length, myIndex + neighborCount + 1);
  for (let i = myIndex + 1; i < behindEnd; i++) picked.set(valid[i].idx, valid[i]);

  const rows = Array.from(picked.values()).sort((a, b) => a.pos - b.pos);
  let prevPos = null;
  return rows.map((c) => {
    let where;
    if (c.idx === myCarIdx) where = 'self';
    else if (c.pos <= leaderCount) where = 'leader';
    else where = 'context';
    const separator = prevPos !== null && c.pos !== prevPos + 1;
    prevPos = c.pos;
    return {
      idx: c.idx, pos: c.pos, where,
      gapToLeader: c.f2Time || 0, lastLap: c.lastLap || 0, separator,
    };
  });
}

export function predictIRatingChange(myIR, opponentIRs, myPos, numCars) {
  if (typeof myIR !== 'number' || myIR < 100) return { delta: null, expected: null };
  const opps = (opponentIRs || []).filter((r) => typeof r === 'number' && r >= 100);
  if (!opps.length) return { delta: 0, expected: 0 };
  let expectedBeats = 0.5; // self-matchup (symmetric: 50% chance against yourself)
  for (const r of opps) {
    expectedBeats += 1 / (1 + Math.pow(10, (r - myIR) / 1600));
  }
  const actualBeats = numCars - myPos;
  const K = 200 / Math.max(1, numCars);
  const delta = Math.round(K * (actualBeats - expectedBeats));
  return { delta, expected: expectedBeats };
}

export function strengthOfField(iRatings) {
  const valid = (iRatings || []).filter((r) => typeof r === 'number' && r >= 100);
  if (!valid.length) return null;
  const SCALE = 1600 / Math.LN2;
  let sumExp = 0;
  for (const r of valid) sumExp += Math.pow(2, -r / 1600);
  return Math.round(SCALE * Math.log(valid.length / sumExp));
}
