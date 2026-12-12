// Verify that JS/TS snippets only import names (and use members) that the
// repo's own packages really export at runtime.
import fs from 'node:fs';
import path from 'node:path';
import { stripJs, lineAt, escapeRe, run, tail } from '../util.js';

const JS_LANGS = new Set(['js', 'ts', 'jsx', 'tsx']);
const IDENT = '[A-Za-z_$][\\w$]*';

function ownPackage(project, spec) {
  return project.packages.find((p) => spec === p.name || spec.startsWith(p.name + '/'));
}

// Extract imports from one snippet. Returns [{spec, kind, name?, local, offset}]
export function parseJsImports(code) {
  const out = [];
  const staticRe = /\bimport\s+(type\s+)?((?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+|\{[^}]*\})?)\s*from\s*(['"])([^'"\n]+)\3/g;
  for (const m of code.matchAll(staticRe)) {
    if (m[1]) continue; // `import type ...`
    const spec = m[4];
    const clause = m[2];
    const clauseStart = m.index + m[0].indexOf(clause);
    out.push({ spec, kind: 'load', offset: m.index });
    const def = clause.match(/^\s*([\w$]+)\s*(?:,|$)/);
    if (def && def[1] !== 'type') out.push({ spec, kind: 'default', local: def[1], offset: clauseStart });
    const ns = clause.match(/\*\s*as\s+([\w$]+)/);
    if (ns) out.push({ spec, kind: 'namespace', local: ns[1], offset: clauseStart + ns.index });
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) addNamed(out, spec, braces[1], clauseStart + braces.index + 1, 'named');
  }
  for (const m of code.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/g)) out.push({ spec: m[2], kind: 'load', offset: m.index });
  const dynRe = /(?:\b(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*)?(?:await\s+)?\b(require|import)\s*\(\s*(['"])([^'"\n]+)\3\s*\)/g;
  for (const m of code.matchAll(dynRe)) {
    const spec = m[4];
    const viaRequire = m[2] === 'require';
    out.push({ spec, kind: 'load', offset: m.index, require: viaRequire });
    if (!m[1]) continue;
    if (m[1].startsWith('{')) addNamed(out, spec, m[1].slice(1, -1), m.index + m[0].indexOf(m[1]) + 1, viaRequire ? 'cjs-named' : 'named', true);
    else out.push({ spec, kind: viaRequire ? 'cjs' : 'namespace', local: m[1], offset: m.index + m[0].indexOf(m[1]) });
  }
  return out;
}

function addNamed(out, spec, body, base, kind, destructure = false) {
  let pos = 0;
  for (const part of body.split(',')) {
    const offset = base + pos + (part.length - part.trimStart().length);
    pos += part.length + 1;
    const t = part.trim();
    if (!t || t.startsWith('type ') || t.startsWith('...')) continue;
    const sep = destructure ? /^([\w$]+)\s*(?::\s*([\w$]+))?(?:\s*=.*)?$/ : /^([\w$]+)(?:\s+as\s+([\w$]+))?$/;
    const m = t.match(sep);
    if (!m) continue;
    out.push({ spec, kind, name: m[1], local: m[2] || m[1], offset });
  }
}

const INTROSPECT = `
const specs = JSON.parse(process.argv[2]);
const { createRequire } = await import('node:module');
const req = createRequire(import.meta.url);
const props = (v) => {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return null;
  const s = new Set(); let o = v; let d = 0;
  try { while (o && d < 8) { for (const k of Reflect.ownKeys(o)) if (typeof k === 'string') s.add(k); o = Object.getPrototypeOf(o); d++; } } catch { return null; }
  return [...s];
};
const out = {};
for (const spec of specs) {
  const r = {};
  try {
    const ns = await import(spec);
    r.ok = true; r.exports = {};
    for (const k of Object.keys(ns)) { let v; try { v = ns[k]; } catch {} r.exports[k] = props(v); }
  } catch (e) { r.ok = false; r.code = e.code || e.name; r.message = String(e.message || e).split('\\n')[0]; }
  try { r.cjs = props(req(spec)); r.cjsOk = true; } catch (e) { r.cjsOk = false; }
  out[spec] = r;
}
process.stdout.write('\\u0000DOCROT' + JSON.stringify(out));
process.exit(0);
`;

function typeOnlyNames(pkgDir) {
  const names = new Set();
  let budget = 8e6;
  const stack = [pkgDir];
  let files = 0;
  while (stack.length && files < 3000 && budget > 0) {
    const d = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { stack.push(p); continue; }
      if (!/\.(d\.[mc]?ts|[mc]?ts|tsx)$/.test(e.name)) continue;
      files++;
      let text;
      try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
      budget -= text.length;
      for (const m of text.matchAll(/\b(?:interface|type)\s+([\w$]+)/g)) names.add(m[1]);
      for (const m of text.matchAll(/\bexport\s+type\s*\{([^}]*)\}/g)) for (const n of m[1].split(',')) names.add(n.trim().split(/\s+as\s+/).pop());
    }
  }
  return names;
}

export async function checkJsApi(ctx) {
  const { project, docs, report, workspace, config } = ctx;
  if (!project.packages.length) return;

  // Gather imports per document (bindings are shared across a document's blocks).
  const perDoc = [];
  const specs = new Set();
  for (const doc of docs) {
    const blocks = doc.parsed.blocks.filter((b) => JS_LANGS.has(b.lang) && !b.directives.has('skip') && !b.directives.has('ignore'));
    if (!blocks.length) continue;
    const entries = [];
    for (const block of blocks) {
      const stripped = stripJs(block.code);
      for (const imp of parseJsImports(block.code)) {
        if (!ownPackage(project, imp.spec)) continue;
        specs.add(imp.spec);
        entries.push({ ...imp, block, line: block.line + lineAt(block.code, imp.offset) });
      }
      block._stripped = stripped;
    }
    if (entries.length) perDoc.push({ doc, blocks, entries });
  }
  if (!specs.size) return;

  workspace.init();
  const script = workspace.file('.mjs', INTROSPECT);
  const res = await run(process.execPath, [script, JSON.stringify([...specs])], { cwd: project.root, timeout: config.timeout * 3, env: config.env });
  const marker = res.stdout.lastIndexOf('\u0000DOCROT');
  if (marker < 0) {
    report({ file: perDoc[0].doc.rel, line: perDoc[0].entries[0].line, rule: 'env', severity: 'warning', message: `Could not introspect packages (${res.timedOut ? 'timed out' : tail(res.stderr, 2) || 'no output'})` });
    return;
  }
  const info = JSON.parse(res.stdout.slice(marker + 7));
  const typeNames = new Map();
  const typesFor = (spec) => {
    const pkg = ownPackage(project, spec);
    if (!typeNames.has(pkg.dir)) typeNames.set(pkg.dir, typeOnlyNames(pkg.dir));
    return typeNames.get(pkg.dir);
  };
  const rootLoads = (spec) => { const pkg = ownPackage(project, spec); return info[pkg.name]?.ok ?? null; };

  for (const { doc, blocks, entries } of perDoc) {
    const reported = new Set();
    const bindings = new Map(); // local -> {spec, props}
    for (const e of entries) {
      const r = info[e.spec];
      const key = `${e.line}:${e.spec}:${e.name || e.kind}`;
      if (reported.has(key)) continue;
      reported.add(key);
      if (e.kind === 'load') {
        if (r.ok || (e.require && r.cjsOk)) continue;
        const notExported = r.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED';
        const subpath = e.spec !== ownPackage(project, e.spec).name;
        if (notExported || (subpath && rootLoads(e.spec) && /NOT_FOUND/.test(r.code || ''))) {
          report({ file: doc.rel, line: e.line, rule: 'unresolvable-import', message: `"${e.spec}" cannot be imported: ${shortErr(r.message)}` });
        } else {
          report({ file: doc.rel, line: e.line, rule: 'env', severity: 'warning', message: `Skipped "${e.spec}": it failed to load (${shortErr(r.message)}). Build/install the package before running docrot.` });
        }
        continue;
      }
      if (!r.ok && !r.cjsOk) continue;
      const exp = r.exports || {};
      if (e.kind === 'named' || e.kind === 'cjs-named') {
        const has = (e.name in exp) || (r.cjs && r.cjs.includes(e.name)) || (exp.default && exp.default.includes(e.name) && e.kind === 'cjs-named');
        if (!has) {
          if (typesFor(e.spec).has(e.name)) continue;
          report({ file: doc.rel, line: e.line, rule: 'missing-export', message: `"${e.name}" is not exported by "${e.spec}"${suggest(e.name, Object.keys(exp))}` });
          continue;
        }
        bindings.set(e.local, { spec: e.spec, label: e.name, props: exp[e.name] ?? null });
      } else if (e.kind === 'default') {
        if (!('default' in exp)) {
          report({ file: doc.rel, line: e.line, rule: 'missing-export', message: `"${e.spec}" has no default export` });
          continue;
        }
        bindings.set(e.local, { spec: e.spec, label: 'default export', props: exp.default });
      } else if (e.kind === 'namespace') {
        bindings.set(e.local, { spec: e.spec, label: 'module', props: Object.keys(exp), isNs: true });
      } else if (e.kind === 'cjs') {
        bindings.set(e.local, { spec: e.spec, label: 'module.exports', props: r.cjs ?? exp.default ?? null });
      }
    }

    // Member usage: X.foo where X is bound to something we introspected.
    for (const [local, b] of bindings) {
      if (!b.props) continue;
      const set = new Set(b.props);
      const re = new RegExp(`(?<![\\w$.])${escapeRe(local)}\\s*\\??\\.\\s*(${IDENT})`, 'g');
      for (const block of blocks) {
        for (const m of block._stripped.matchAll(re)) {
          const member = m[1];
          if (set.has(member)) continue;
          if (b.isNs && typesFor(b.spec).has(member)) continue;
          const line = block.line + lineAt(block._stripped, m.index);
          const key = `${line}:${local}.${member}`;
          if (reported.has(key)) continue;
          reported.add(key);
          const what = b.isNs ? `"${b.spec}" does not export "${member}"` : `"${member}" does not exist on ${b.label === 'default export' || b.label === 'module.exports' ? `the ${b.label} of "${b.spec}"` : `"${b.label}" from "${b.spec}"`}`;
          report({ file: doc.rel, line, rule: b.isNs ? 'missing-export' : 'missing-member', message: what + suggest(member, b.props) });
        }
      }
    }
  }
}

export function suggest(name, candidates) {
  let best = null;
  let bestD = Infinity;
  for (const c of candidates || []) {
    if (c.startsWith('__') || ['constructor', 'prototype', 'length', 'name', 'caller', 'arguments'].includes(c)) continue;
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bestD) { bestD = d; best = c; }
  }
  return best && bestD <= Math.max(2, Math.floor(name.length / 3)) ? ` (did you mean "${best}"?)` : '';
}

function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

export function shortErr(msg) {
  return String(msg).replace(/\s+(?:in|imported from)\s+\/\S+.*$/, '').trim();
}
