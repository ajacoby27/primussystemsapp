// scripts/telemetry/cli.js
// Thin CLI: read an .ibt, convert it, write the JSON next to it, print the lap table.
// Usage: node scripts/telemetry/cli.js <file.ibt> [lapNumber]
import fs from 'node:fs';
import path from 'node:path';
import { convertSession } from './convert.js';

function main(argv) {
  const input = argv[2];

  if (!input) {
    console.error('Usage: node scripts/telemetry/cli.js <file.ibt>');
    console.error('   or: drag an .ibt file onto convert-ibt.bat');
    process.exit(1);
  }

  let buf;
  try {
    buf = fs.readFileSync(input);
  } catch (e) {
    console.error('Could not read file: ' + input + '\n  ' + e.message);
    process.exit(1);
  }

  let result;
  try {
    result = convertSession(buf);
  } catch (e) {
    console.error('Not a usable iRacing telemetry file: ' + e.message);
    process.exit(1);
  }

  // Lap table
  console.log('\nLaps in ' + path.basename(input) + ':');
  for (const l of result.laps) {
    const time = l.complete ? l.timeStr : '—  (in/out lap)';
    const mark = l.lap === result.chosenLap ? '  <- fastest' : '';
    console.log('  Lap ' + String(l.lap).padStart(3) + '   ' + time + mark);
  }

  const outPath = path.join(path.dirname(path.resolve(input)), result.suggestedName);
  fs.writeFileSync(outPath, JSON.stringify(result.json));
  console.log('\nWrote ' + result.laps.length + ' laps -> ' + outPath);
  console.log('Drop that file into the Primus Telemetry view, then pick a lap.');
}

main(process.argv);
