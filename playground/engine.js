// Browser engine for the docrot playground. It reuses docrot's real parsing code
// from ../src and swaps the Node-only parts (imports, --help, files) for
// in-browser equivalents: the package is imported from a Blob URL, snippets run
// in a module Worker.
import { parseMarkdown } from '../src/markdown.js';
import { stripJs, lineAt, escapeRe } from '../src/text.js';
import { parseJsImports, suggest } from '../src/checks/jsparse.js';
import { matchOutput } from '../src/checks/output.js';
import { checkVersions } from '../src/checks/versions.js';

export const SEVERITY = {
  'broken-link': 'error', 'broken-anchor': 'error', 'missing-export': 'error', 'missing-member': 'error',
  'unknown-flag': 'error', 'unknown-script': 'error', 'run-failed': 'error', 'output-mismatch': 'error',
  'stale-version': 'warning', env: 'warning',
};

const PLAYGROUND_FILES = new Set(['README.md', 'index.js', 'package.json']);
const JS = new Set(['js', 'ts']);
const SHELL = new Set(['sh', 'console']);
let lastUrls = [];

function props(v) {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return null;
  const s = new Set();
  let o = v;
  for (let d = 0; o && d < 8; d++) { for (const k of Reflect.ownKeys(o)) if (typeof k === 'string') s.add(k); o = Object.getPrototypeOf(o); }
  return [...s];
}

const WORKER = `
const out = [];
const ident = /^[A-Za-z_$][\\w$]*$/;
function fmt(v, d = 0, top = true) {
  if (typeof v === 'string') return top ? v : "'" + v + "'";
  if (v === null) return 'null';
  if (typeof v === 'undefined') return 'undefined';
  if (typeof v === 'bigint') return v + 'n';
  if (typeof v === 'function') return /^class\\b/.test(Function.prototype.toString.call(v)) ? '[class ' + (v.name || '(anonymous)') + ']' : '[Function: ' + (v.name || '(anonymous)') + ']';
  if (typeof v !== 'object') return String(v);
  if (d > 2) return Array.isArray(v) ? '[Array]' : '[Object]';
  if (Array.isArray(v)) return v.length ? '[ ' + v.map((x) => fmt(x, d + 1, false)).join(', ') + ' ]' : '[]';
  const keys = Object.keys(v);
  return keys.length ? '{ ' + keys.map((k) => (ident.test(k) ? k : "'" + k + "'") + ': ' + fmt(v[k], d + 1, false)).join(', ') + ' }' : '{}';
}
console.log = console.info = (...a) => out.push(a.map((x) => fmt(x)).join(' '));
self.onmessage = async (e) => {
  try { await import(e.data); postMessage({ ok: true, out: out.join('\\n') }); }
  catch (err) { postMessage({ ok: false, out: out.join('\\n'), error: (err && err.name ? err.name + ': ' : '') + (err && err.message || String(err)) }); }
};`;

function runInWorker(url, timeout = 2000) {
  return new Promise((resolve) => {
    const w = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), { type: 'module' });
    const t = setTimeout(() => { w.terminate(); resolve({ ok: false, out: '', error: `timed out after ${timeout}ms` }); }, timeout);
    w.onmessage = (e) => { clearTimeout(t); w.terminate(); resolve(e.data); };
    w.onerror = (e) => { clearTimeout(t); w.terminate(); resolve({ ok: false, out: '', error: e.message || 'worker error' }); e.preventDefault(); };
    w.postMessage(url);
  });
}

const blobUrl = (code) => {
  const u = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  lastUrls.push(u);
  return u;
};

function tokenize(cmd) {
  return (cmd.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((t) => t.replace(/^["']|["']$/g, ''));
}

export async function analyze({ readme, indexJs, packageJson, help }) {
  lastUrls.forEach((u) => URL.revokeObjectURL(u));
  lastUrls = [];
  const findings = [];
  const report = (f) => findings.push({ ...f, severity: f.severity || SEVERITY[f.rule] || 'error' });
  const parsed = parseMarkdown(readme);
  const doc = { rel: 'README.md', parsed };

  let pkg = {};
  try { pkg = JSON.parse(packageJson); } catch (e) { report({ line: 1, rule: 'env', severity: 'warning', message: `package.json is not valid JSON (${e.message})`, file: 'package.json' }); }
  const name = pkg.name || 'acme-lib';
  const bins = typeof pkg.bin === 'string' ? [name.replace(/^@[^/]+\//, '')] : Object.keys(pkg.bin || {});
  const scripts = pkg.scripts || {};

  // ---- links & anchors
  for (const link of parsed.links) {
    const t = link.target;
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(t)) continue;
    const [p, hash] = t.split('#');
    if (!p) {
      const h = decodeURIComponent(hash || '');
      const loose = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      if (h && !parsed.anchors.has(h) && ![...parsed.anchors].some((a) => loose(a) === loose(h))) {
        const s = suggest(h, [...parsed.anchors]);
        report({ line: link.line, rule: 'broken-anchor', message: `No heading for "#${h}" in this file${s}` });
      }
    } else if (!PLAYGROUND_FILES.has(p.replace(/^\.\//, ''))) {
      report({ line: link.line, rule: 'broken-link', message: `Link target "${p}" does not exist` });
    }
  }

  // ---- versions (docrot's own implementation)
  checkVersions({ project: { packages: [{ name, version: pkg.version, private: false }], python: { dists: [] } }, docs: [doc], report: (f) => report(f) });

  // ---- the package, imported for real
  const indexUrl = blobUrl(indexJs);
  let exportsMap = null;
  try {
    const ns = await import(indexUrl);
    exportsMap = {};
    for (const k of Object.keys(ns)) exportsMap[k] = props(ns[k]);
  } catch (e) {
    report({ line: 1, rule: 'env', severity: 'warning', message: `index.js failed to load: ${e.message}`, file: 'index.js' });
  }

  // ---- imports and members
  const blocks = parsed.blocks.filter((b) => JS.has(b.lang) && !b.directives.has('skip'));
  if (exportsMap) {
    const bindings = new Map();
    for (const b of blocks) {
      for (const imp of parseJsImports(b.code)) {
        if (imp.spec !== name && !imp.spec.startsWith(name + '/')) continue;
        const line = b.line + lineAt(b.code, imp.offset);
        if (imp.spec !== name) { report({ line, rule: 'missing-export', message: `"${imp.spec}" is not exported by the package` }); continue; }
        if (imp.kind === 'named' || imp.kind === 'cjs-named') {
          if (!(imp.name in exportsMap)) report({ line, rule: 'missing-export', message: `"${imp.name}" is not exported by "${name}"${suggest(imp.name, Object.keys(exportsMap))}` });
          else bindings.set(imp.local, { label: `"${imp.name}"`, props: exportsMap[imp.name] });
        } else if (imp.kind === 'default') {
          if (!('default' in exportsMap)) report({ line, rule: 'missing-export', message: `"${name}" has no default export` });
          else bindings.set(imp.local, { label: 'the default export', props: exportsMap.default });
        } else if (imp.kind === 'namespace') {
          bindings.set(imp.local, { label: `"${name}"`, props: Object.keys(exportsMap), ns: true });
        }
      }
    }
    for (const [local, bd] of bindings) {
      if (!bd.props) continue;
      const re = new RegExp(`(?<![\\w$.])${escapeRe(local)}\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)`, 'g');
      for (const b of blocks) {
        const code = stripJs(b.code);
        for (const m of code.matchAll(re)) {
          if (bd.props.includes(m[1])) continue;
          report({ line: b.line + lineAt(code, m.index), rule: bd.ns ? 'missing-export' : 'missing-member', message: `"${m[1]}" does not exist on ${bd.label}${suggest(m[1], bd.props)}` });
        }
      }
    }
  }

  // ---- shell: npm scripts and CLI flags
  for (const b of parsed.blocks) {
    if (!SHELL.has(b.lang) || b.directives.has('skip')) continue;
    b.code.split('\n').forEach((raw, i) => {
      const prompted = /^\s*\$ /.test(raw);
      if (b.lang === 'console' && !prompted) return;
      const line = b.line + i;
      for (const part of raw.replace(/^\s*\$ /, '').replace(/(^|\s)#.*$/, '').split(/&&|\|\||;|\|/)) {
        const [cmd, ...args] = tokenize(part.trim());
        if (!cmd) continue;
        if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd)) {
          const a = args.filter((x) => !x.startsWith('-'));
          const script = ['run', 'run-script'].includes(a[0]) ? a[1] : (cmd === 'npm' && a[0] === 'test' ? 'test' : null);
          if (script && !(script in scripts)) report({ line, rule: 'unknown-script', message: `package.json has no "${script}" script${suggest(script, Object.keys(scripts))}` });
          continue;
        }
        const bin = cmd === 'npx' ? args.shift() : cmd;
        if (!bins.includes(bin)) continue;
        if (!/--[A-Za-z]/.test(help)) continue;
        for (const f of args.filter((x) => /^--[A-Za-z]/.test(x)).map((x) => x.split('=')[0])) {
          if (f === '--help' || f === '--version') continue;
          const bare = f.replace(/^--no-/, '--');
          const ok = [f, bare].some((v) => new RegExp(`(^|[^\\w-])${escapeRe(v)}(?![\\w-])`).test(help));
          if (!ok) {
            const flags = [...help.matchAll(/--[A-Za-z][\w-]*/g)].map((m) => m[0]);
            report({ line, rule: 'unknown-flag', message: `\`${bin}\` does not document ${f} in its --help output${suggest(f, flags)}` });
          }
        }
      }
    });
  }

  // ---- run snippets that document their output (or are marked run)
  const all = parsed.blocks;
  for (let i = 0; i < all.length; i++) {
    const b = all[i];
    if (!JS.has(b.lang) || b.directives.has('skip')) continue;
    const next = all[i + 1];
    const expect = next && (next.lang === 'output' || next.directives.has('output')) ? next : null;
    if (!expect && !b.directives.has('run')) continue;
    if (!exportsMap) continue;
    const code = b.code.replace(new RegExp(`(from\\s*|import\\s*\\(\\s*)(['"])${escapeRe(name)}\\2`, 'g'), (m, pre) => `${pre}'${indexUrl}'`);
    const res = await runInWorker(blobUrl(code));
    if (!res.ok) { report({ line: b.fenceLine, rule: 'run-failed', message: `Snippet threw: ${res.error}` }); continue; }
    if (expect && !matchOutput(res.out, expect.code)) {
      report({ line: expect.fenceLine, rule: 'output-mismatch', message: `Documented output differs from actual output`, detail: { documented: expect.code.trim(), actual: res.out.trim() } });
    }
  }

  // apply inline directives
  const kept = findings.filter((f) => {
    if (f.file && f.file !== 'README.md') return true;
    if (parsed.fileDisableAll || parsed.fileDisabled.has(f.rule)) return false;
    const ld = parsed.lineDisabled.get(f.line);
    return !(ld === '*' || (ld && ld.has(f.rule)));
  });
  kept.sort((a, b) => (a.file ? 1 : 0) - (b.file ? 1 : 0) || a.line - b.line);
  return {
    findings: kept,
    stats: { blocks: parsed.blocks.length, links: parsed.links.length, exports: exportsMap ? Object.keys(exportsMap).length : 0 },
  };
}
