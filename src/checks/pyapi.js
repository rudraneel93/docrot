// Verify that Python snippets import names / use attributes that the repo's own
// modules really provide.
import path from 'node:path';
import { stripPy, lineAt, escapeRe, run, tail } from '../util.js';

const PY_LANGS = new Set(['py', 'pycon']);

export function pyCode(block) {
  if (block.lang !== 'pycon' && !/^>>> /m.test(block.code)) return block.code;
  // Keep only interactive input lines, preserving line positions.
  return block.code.split('\n').map((l) => (/^(>>>|\.\.\.) ?/.test(l) ? l.replace(/^(>>>|\.\.\.) ?/, '') : '')).join('\n');
}

export function parsePyImports(code) {
  const out = [];
  for (const m of code.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n;]+)/gm)) {
    const mod = m[1];
    if (mod.startsWith('.')) continue;
    const bodyStart = m.index + m[0].indexOf(m[2]);
    let pos = 0;
    for (const part of m[2].replace(/[()]/g, ' ').split(',')) {
      const offset = bodyStart + pos + (part.length - part.trimStart().length);
      pos += part.length + 1;
      const t = part.trim().replace(/\\$/, '').trim();
      const mm = t.match(/^(\w+)(?:\s+as\s+(\w+))?$/);
      if (!mm || mm[1] === '*') continue;
      out.push({ module: mod, path: [mm[1]], local: mm[2] || mm[1], offset });
    }
  }
  for (const m of code.matchAll(/^[ \t]*import[ \t]+([^\n;]+)/gm)) {
    let pos = 0;
    const bodyStart = m.index + m[0].indexOf(m[1]);
    for (const part of m[1].split(',')) {
      const offset = bodyStart + pos + (part.length - part.trimStart().length);
      pos += part.length + 1;
      const mm = part.trim().match(/^([\w.]+)(?:\s+as\s+(\w+))?$/);
      if (!mm) continue;
      if (mm[2]) out.push({ module: mm[1], path: [], local: mm[2], offset });
      else out.push({ module: mm[1].split('.')[0], path: [], local: mm[1].split('.')[0], offset, alsoModule: mm[1] });
    }
  }
  return out;
}

const RESOLVER = String.raw`
import sys, json, importlib, inspect
sys.path[:0] = json.loads(sys.argv[1])
queries = json.loads(sys.stdin.read())
def resolve(q):
    mod, path = q["module"], q["path"]
    try:
        obj = importlib.import_module(mod)
    except ModuleNotFoundError as e:
        return {"ok": False, "kind": "import-error", "error": str(e), "missing": e.name}
    except BaseException as e:
        return {"ok": False, "kind": "import-error", "error": "%s: %s" % (type(e).__name__, e)}
    cur = mod
    for i, name in enumerate(path):
        try:
            if hasattr(obj, name):
                obj = getattr(obj, name); cur = cur + "." + name; continue
        except BaseException:
            return {"ok": True}
        if inspect.ismodule(obj):
            sub = cur + "." + name
            try:
                obj = importlib.import_module(sub); cur = sub; continue
            except ModuleNotFoundError as e:
                if e.name != sub:
                    return {"ok": False, "kind": "import-error", "error": str(e), "missing": e.name}
            except BaseException as e:
                return {"ok": False, "kind": "import-error", "error": "%s: %s" % (type(e).__name__, e)}
            names = [n for n in dir(obj) if not n.startswith("_")]
            return {"ok": False, "kind": "missing", "at": i, "owner": cur, "parent": "module", "candidates": names}
        if inspect.isclass(obj):
            ann = {}
            for k in obj.__mro__:
                ann.update(getattr(k, "__annotations__", {}) or {})
            if name in ann or name in getattr(obj, "__slots__", ()):
                return {"ok": True}
            names = [n for n in dir(obj) if not n.startswith("_")]
            return {"ok": False, "kind": "missing", "at": i, "owner": cur, "parent": "class", "candidates": names}
        return {"ok": True}
    return {"ok": True}
out = [resolve(q) for q in queries]
sys.stdout.write("\x00DOCROT" + json.dumps(out))
sys.stdout.flush()
`;

export async function checkPyApi(ctx) {
  const { project, docs, report, workspace, config } = ctx;
  const own = project.python.modules;
  if (!own.size) return;
  const queries = [];
  const qIndex = new Map();
  const addQuery = (q, site) => {
    const key = q.module + '|' + q.path.join('.');
    if (!qIndex.has(key)) { qIndex.set(key, queries.length); queries.push({ ...q, sites: [] }); }
    queries[qIndex.get(key)].sites.push(site);
  };

  for (const doc of docs) {
    const blocks = doc.parsed.blocks.filter((b) => PY_LANGS.has(b.lang) && !b.directives.has('skip') && !b.directives.has('ignore'));
    const bindings = new Map();
    const stripped = new Map();
    for (const block of blocks) {
      const code = stripPy(pyCode(block));
      stripped.set(block, code);
      for (const imp of parsePyImports(code)) {
        if (!own.has(imp.module.split('.')[0])) continue;
        const line = block.line + lineAt(code, imp.offset);
        addQuery({ module: imp.alsoModule || imp.module, path: imp.path }, { doc, line, label: imp.local });
        bindings.set(imp.local, { module: imp.module, path: imp.path });
      }
    }
    for (const [local, b] of bindings) {
      const re = new RegExp(`(?<![\\w.])${escapeRe(local)}((?:\\s*\\.\\s*[A-Za-z_]\\w*)+)`, 'g');
      for (const block of blocks) {
        const code = stripped.get(block).replace(/^[ \t]*(?:from|import)[ \t][^\n]*/gm, (l) => ' '.repeat(l.length));
        for (const m of code.matchAll(re)) {
          const chain = m[1].split('.').map((s) => s.trim()).filter(Boolean);
          const line = block.line + lineAt(code, m.index);
          addQuery({ module: b.module, path: [...b.path, ...chain] }, { doc, line, label: `${local}.${chain.join('.')}` });
        }
      }
    }
  }
  if (!queries.length) return;

  const res = await run(config.python, ['-c', RESOLVER, JSON.stringify([...project.python.paths, project.root])], {
    cwd: project.root,
    input: JSON.stringify(queries.map(({ module, path: p }) => ({ module, path: p }))),
    timeout: config.timeout * 3,
    env: config.env,
  });
  const marker = res.stdout.lastIndexOf('\u0000DOCROT');
  const first = queries[0].sites[0];
  if (marker < 0) {
    report({ file: first.doc.rel, line: first.line, rule: 'env', severity: 'warning', message: `Could not run ${config.python} to check Python snippets (${res.timedOut ? 'timed out' : tail(res.stderr, 2) || 'no output'})` });
    return;
  }
  const results = JSON.parse(res.stdout.slice(marker + 7));
  const envWarned = new Set();
  results.forEach((r, i) => {
    if (r.ok) return;
    const q = queries[i];
    const site = q.sites[0];
    if (r.kind === 'import-error') {
      const ownMissing = r.missing && own.has(r.missing.split('.')[0]);
      if (ownMissing) {
        for (const s of q.sites) report({ file: s.doc.rel, line: s.line, rule: 'unresolvable-import', message: `Module "${r.missing}" does not exist` });
      } else if (!envWarned.has(q.module)) {
        envWarned.add(q.module);
        report({ file: site.doc.rel, line: site.line, rule: 'env', severity: 'warning', message: `Skipped "${q.module}": import failed (${r.error}). Install the project's dependencies before running docrot.` });
      }
      return;
    }
    const missing = q.path[r.at];
    const isTopImport = q.path.length === 1;
    const failKey = q.module + '|' + q.path.slice(0, r.at + 1).join('.');
    if (envWarned.has(failKey)) return;
    envWarned.add(failKey);
    for (const s of q.sites) {
      report({
        file: s.doc.rel, line: s.line,
        rule: r.parent === 'module' && isTopImport ? 'missing-export' : 'missing-member',
        message: `"${missing}" does not exist on ${r.parent} "${r.owner}"${suggestPy(missing, r.candidates)}`,
      });
    }
  });
}

import { suggest as suggestPy } from './jsapi.js';
