#!/usr/bin/env node
const [sub, ...rest] = process.argv.slice(2);
if (sub === 'build' && rest.includes('--help')) console.log('acme build [--watch] [--minify]');
else if (process.argv.includes('--help')) console.log('acme <command>\n  --verbose   more output\n  --out <dir> output dir\n  --[no-]color');
