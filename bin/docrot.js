#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    console.error(err.usage ? `docrot: ${err.message}\nRun \`docrot --help\` for usage.` : (err.stack || String(err)));
    process.exitCode = 2;
  },
);
