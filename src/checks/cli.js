// Shell snippets: npm scripts, make targets, and flags passed to the repo's own CLIs.
import fs from 'node:fs';
import path from 'node:path';
import { run, escapeRe } from '../util.js';

const SHELL_LANGS = new Set(['sh', 'console']);
const NPM_BUILTIN_SCRIPTS = { test: 'test', t: 'test', tst: 'test', start: 'start', stop: 'stop', restart: 'restart' };

export function tokenize(cmd) {
  const tokens = [];
  let cur = '';
  let q = null;
  let has = false;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = null; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) tokens.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (has || cur) tokens.push(cur);
  return tokens;
}

// Split a snippet into commands with their line numbers.
export function shellCommands(block) {
  const lines = block.code.split('\n');
  const prompted = block.lang === 'console' || lines.some((l) => /^\s*[$%] /.test(l));
  const cmds = [];
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    if (prompted) {
      const m = l.match(/^\s*[$%] (.*)$/);
      if (!m) continue;
      l = m[1];
    }
    const start = i;
    while (l.endsWith('\\') && i + 1 < lines.length) l = l.slice(0, -1) + ' ' + lines[++i].replace(/^\s*> ?/, '');
    l = l.replace(/(^|\s)#.*$/, '');
    for (const part of l.split(/\s*(?:&&|\|\||;|\|)\s*/)) {
      const tokens = tokenize(part.trim());
      while (tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
      if (tokens[0] === 'sudo') tokens.shift();
      if (tokens.length) cmds.push({ tokens, line: block.line + start });
    }
  }
  return cmds;
}

export async function checkCli(ctx) {
  const { project, docs, report, config } = ctx;
  const helpCache = new Map();
  const flagUses = [];

  for (const doc of docs) {
    for (const block of doc.parsed.blocks) {
      if (!SHELL_LANGS.has(block.lang) || block.directives.has('skip') || block.directives.has('ignore')) continue;
      for (const { tokens, line } of shellCommands(block)) {
        const [cmd, ...args] = tokens;
        // npm / pnpm / yarn / bun run <script>
        if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd) && project.packages.length) {
          const filtered = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && /^(-w|--workspace|--filter|-F|--prefix|-C)$/.test(args[i - 1])));
          let script = null;
          if (['run', 'run-script', 'rum', 'urn'].includes(filtered[0])) script = filtered[1];
          else if (cmd === 'npm' && NPM_BUILTIN_SCRIPTS[filtered[0]]) script = NPM_BUILTIN_SCRIPTS[filtered[0]];
          if (script && !/[$<{]/.test(script) && !project.scripts.has(script) && script !== 'start' && script !== 'stop' && script !== 'restart') {
            report({ file: doc.rel, line, rule: 'unknown-script', message: `package.json has no "${script}" script` });
          }
          // npx-style invocations of our own bins
          if ((cmd === 'pnpm' && ['exec', 'dlx'].includes(filtered[0])) || (cmd === 'yarn' && project.bins[filtered[0]])) {
            const rest = cmd === 'pnpm' ? args.slice(args.indexOf(filtered[0]) + 1) : args.slice(args.indexOf(filtered[0]));
            pushBin(rest, doc, line);
          }
          continue;
        }
        if (cmd === 'make' && project.make) {
          for (const a of args) {
            if (a.startsWith('-') || a.includes('=')) continue;
            if (!project.make.has(a)) report({ file: doc.rel, line, rule: 'unknown-make-target', message: `Makefile has no "${a}" target` });
          }
          continue;
        }
        if (['npx', 'bunx', 'uvx', 'pipx'].includes(cmd)) {
          const rest = args.filter((a, i) => !(a.startsWith('-') && i === 0) && a !== 'run');
          pushBin(stripVersion(rest), doc, line);
          continue;
        }
        if (/^python[\d.]*$/.test(cmd) && args[0] === '-m' && project.python.modules.has((args[1] || '').split('.')[0])) {
          flagUses.push({ bin: `python -m ${args[1]}`, spec: { kind: 'pymod', module: args[1] }, args: args.slice(2), doc, line });
          continue;
        }
        pushBin(tokens, doc, line);
      }
    }
  }

  function stripVersion(tokens) {
    if (!tokens.length) return tokens;
    const [first, ...rest] = tokens;
    return [first.replace(/(.)@[^/]*$/, '$1'), ...rest];
  }

  function pushBin(tokens, doc, line) {
    let [name, ...args] = tokens;
    if (!name) return;
    name = name.replace(/^\.\/node_modules\/\.bin\//, '');
    let spec = project.bins[name];
    if (!spec) {
      const pkg = project.packages.find((p) => p.name === name && Object.keys(p.bins).length === 1);
      if (pkg) { const [bin] = Object.keys(pkg.bins); spec = project.bins[bin]; name = bin; }
    }
    if (!spec) return;
    flagUses.push({ bin: name, spec, args, doc, line });
  }

  if (config.checks.cliHelp === false) flagUses.length = 0;
  for (const use of flagUses) {
    const flags = use.args.filter((a) => /^--[A-Za-z]/.test(a)).map((a) => a.split('=')[0]);
    if (!flags.length) continue;
    const sub = use.args.find((a) => !a.startsWith('-'));
    const root = await help(use.spec, []);
    const subHelp = sub && /^[a-z][\w:-]*$/.test(sub) ? await help(use.spec, [sub]) : '';
    const text = root + '\n' + subHelp;
    if (!/--[A-Za-z]/.test(text)) continue; // can't verify
    for (const f of flags) {
      if (['--help', '--version'].includes(f)) continue;
      const bare = f.replace(/^--no-/, '--');
      const variants = [f, bare, bare.replace(/^--/, '--[no-]'), bare.replace(/^--/, '--no-')];
      const ok = variants.some((v) => new RegExp(`(^|[^\\w-])${escapeRe(v)}(?![\\w-])`).test(text));
      if (!ok) report({ file: use.doc.rel, line: use.line, rule: 'unknown-flag', message: `\`${use.bin}${sub ? ' ' + sub : ''}\` does not document ${f} in its --help output` });
    }
  }

  async function help(spec, sub) {
    const key = JSON.stringify([spec, sub]);
    if (helpCache.has(key)) return helpCache.get(key);
    let cmd;
    let args;
    if (spec.kind === 'node') {
      let isNode = /\.[mc]?[jt]s$/.test(spec.path);
      if (!isNode) { try { isNode = /node/.test(fs.readFileSync(spec.path, 'utf8').split('\n')[0]); } catch {} }
      [cmd, args] = isNode ? [process.execPath, [spec.path, ...sub, '--help']] : [spec.path, [...sub, '--help']];
    } else if (spec.kind === 'python') {
      const [mod, fn] = spec.entry.split(':');
      const code = `import sys; sys.path[:0]=${JSON.stringify(project.python.paths)}; sys.argv=['x']+${JSON.stringify([...sub, '--help'])}; import importlib; f=importlib.import_module(${JSON.stringify(mod)})${(fn || '').split('.').filter(Boolean).map((p) => `.${p}`).join('')}; r=f(); sys.exit(r if isinstance(r,int) else 0)`;
      [cmd, args] = [config.python, ['-c', code]];
    } else if (spec.kind === 'pymod') {
      [cmd, args] = [config.python, ['-m', spec.module, ...sub, '--help']];
    }
    const r = await run(cmd, args, { cwd: project.root, timeout: config.timeout, env: { ...config.env, PYTHONPATH: [...project.python.paths, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), NO_COLOR: '1' } });
    const text = r.timedOut ? '' : r.stdout + '\n' + r.stderr;
    helpCache.set(key, text);
    return text;
  }
}
