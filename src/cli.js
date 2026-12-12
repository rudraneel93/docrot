import fs from 'node:fs';
import path from 'node:path';
import { check } from './index.js';
import { formatPretty, formatGithub, writeStepSummary } from './report.js';
import { licenseGate, PRO_URL } from './license.js';
import { printBanner, spinner } from './banner.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `docrot ${VERSION}: fail CI when your docs drift from your code

Usage:
  docrot [check] [paths...] [options]
  docrot init                 add a config file and a GitHub Actions workflow

Options:
  --run <none|marked|all>     execute snippets (default: marked; see README)
  --format <pretty|github|json>
                              output format (default: github on GitHub Actions)
  --rule <name>=<off|warn|error>
                              override a rule's severity (repeatable)
  --root <dir>, -C <dir>      repository root (default: current directory)
  --config <file>             config file (default: .docrot.json)
  --timeout <ms>              per-snippet timeout (default: 15000)
  --no-exec                   never execute repository code (static checks only;
                              use for pull requests from forks)
  --no-fail                   always exit 0
  --no-banner                 skip the startup banner
  --version, --help

Rules:
  broken-link, broken-anchor, missing-export, missing-member, unresolvable-import,
  unknown-flag, unknown-script, unknown-make-target, run-failed, output-mismatch,
  stale-version
`;

export async function main(argv) {
  const opts = { paths: [], rules: {} };
  let format = process.env.GITHUB_ACTIONS === 'true' ? 'github' : 'pretty';
  let fail = true;
  let cmd = 'check';
  let banner = !process.env.DOCROT_NO_BANNER;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = a.includes('=') ? a.split('=').slice(1).join('=') : argv[++i]; if (v === undefined) throw usage(`${a} needs a value`); return v; };
    const flag = a.split('=')[0];
    if (a === '--help' || a === '-h') { process.stdout.write(HELP); return 0; }
    if (a === '--version' || a === '-v') { console.log(VERSION); return 0; }
    if (flag === '--run') { opts.run = val(); if (!['none', 'marked', 'all'].includes(opts.run)) throw usage(`--run must be none, marked or all`); }
    else if (flag === '--format') format = val();
    else if (flag === '--config') opts.config = val();
    else if (flag === '--root' || a === '-C') opts.cwd = val();
    else if (flag === '--timeout') opts.timeout = Number(val());
    else if (flag === '--rule') { const [k, v] = val().split('='); opts.rules[k] = v; }
    else if (a === '--no-fail') fail = false;
    else if (a === '--no-exec') opts.noExec = true;
    else if (a === '--no-banner') banner = false;
    else if (a.startsWith('-')) throw usage(`unknown option ${a}`);
    else if (i === 0 && (a === 'check' || a === 'init')) cmd = a;
    else opts.paths.push(a);
  }
  if (cmd === 'init') return init(path.resolve(opts.cwd || process.cwd()));

  const gate = licenseGate();
  const interactive = banner && format === 'pretty' && process.stdout.isTTY && !process.env.CI && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  let spin = null;
  if (interactive) {
    await printBanner(VERSION);
    spin = spinner();
    opts.onStage = (s) => spin.stage(s);
    spin.stage('scan');
  }
  let result;
  try { result = await check(opts); } finally { spin?.stop(); }

  if (format === 'json') console.log(JSON.stringify(result, null, 2));
  else if (format === 'github') {
    const ann = formatGithub(result);
    if (ann) console.log(ann);
    console.log(formatPretty(result));
    writeStepSummary(result);
  } else console.log(formatPretty(result));

  if (gate.required && !gate.licensed) {
    const msg = `docrot found ${result.counts.errors} error(s), but this is a private repository without a docrot Pro license (${gate.reason}), so the build was not failed. Add a DOCROT_LICENSE secret to enforce: ${PRO_URL}`;
    console.log(format === 'github' ? `::notice title=docrot Pro::${msg}` : msg);
    return 0;
  }
  return fail && result.counts.errors > 0 ? 1 : 0;
}

function usage(msg) { const e = new Error(msg); e.usage = true; return e; }

function init(root) {
  const created = [];
  const cfg = path.join(root, '.docrot.json');
  if (!fs.existsSync(cfg)) {
    fs.writeFileSync(cfg, JSON.stringify({ run: 'marked', exclude: [], rules: { 'stale-version': 'warn' } }, null, 2) + '\n');
    created.push('.docrot.json');
  }
  const wf = path.join(root, '.github', 'workflows', 'docrot.yml');
  if (!fs.existsSync(wf)) {
    const hasLock = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'].find((f) => fs.existsSync(path.join(root, f)));
    const install = hasLock === 'pnpm-lock.yaml' ? 'npx pnpm@9 install --frozen-lockfile' : hasLock === 'yarn.lock' ? 'yarn install --frozen-lockfile' : hasLock ? 'npm ci' : null;
    const py = fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'setup.py'));
    const pj = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; } })();
    const steps = [
      '      - uses: actions/checkout@v4',
      '      - uses: actions/setup-node@v4',
      '        with:',
      '          node-version: 22',
    ];
    if (py) steps.push('      - uses: actions/setup-python@v5', '        with:', "          python-version: '3.12'", '      - run: pip install -e .');
    if (install) steps.push(`      - run: ${install}`);
    if (pj.scripts?.build) steps.push('      - run: npm run build');
    steps.push('      - uses: rudraneel93/docrot@v1', '        with:', '          license: ${{ secrets.DOCROT_LICENSE }}  # only needed for private repos');
    fs.mkdirSync(path.dirname(wf), { recursive: true });
    fs.writeFileSync(wf, `name: docs\non:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  docrot:\n    runs-on: ubuntu-latest\n    steps:\n${steps.join('\n')}\n`);
    created.push('.github/workflows/docrot.yml');
  }
  try {
    const gi = path.join(root, '.gitignore');
    const text = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
    if (!text.includes('.docrot-tmp')) { fs.appendFileSync(gi, (text && !text.endsWith('\n') ? '\n' : '') + '.docrot-tmp/\n'); created.push('.gitignore entry'); }
  } catch {}
  console.log(created.length ? `Created ${created.join(', ')}.\nRun \`npx docrot\` to check your docs now.` : 'docrot is already set up here.');
  return 0;
}
