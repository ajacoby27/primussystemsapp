// scripts/telemetry/cli.js
// Thin CLI: read an .ibt, convert it, write the JSON next to it, print the lap table.
// Usage: node scripts/telemetry/cli.js <file.ibt> [lapNumber]
import fs from 'node:fs';
import path from 'node:path';
import { convert } from './convert.js';

function main(argv) {
  const input = argv[2];
  const lapArg = argv[3];

  if (!input) {
    console.error('Usage: node scripts/telemetry/cli.js <file.ibt> [lapNumber]');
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
    result = convert(buf, lapArg ? { lap: parseInt(lapArg, 10) } : {});
  } catch (e) {
    console.error('Not a usable iRacing telemetry file: ' + e.message);
    process.exit(1);
  }

  // Lap table
  console.log('\nLaps in ' + path.basename(input) + ':');
  for (const l of result.laps) {
    const time = l.complete ? l.timeStr : '—  (incomplete)';
    const mark = l.lap === result.chosenLap ? '  <- exported' : '';
    console.log('  Lap ' + String(l.lap).padStart(3) + '   ' + time + mark);
  }

  const outPath = path.join(path.dirname(path.resolve(input)), result.suggestedName);
  fs.writeFileSync(outPath, JSON.stringify(result.json));
  console.log('\nWrote lap ' + result.chosenLap + ' -> ' + outPath);
  console.log('Drop that file into the Primus Telemetry view.');
  if (!lapArg) {
    console.log('To export a different lap: drag the .ibt on again, or run');
    console.log('  node scripts/telemetry/cli.js "' + input + '" <lapNumber>');
  }
}

main(process.argv);
