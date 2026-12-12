// Discover what the repository actually exposes: Node packages (incl. workspaces),
// Python modules, CLI entry points, npm scripts and make targets.
import fs from 'node:fs';
import path from 'node:path';

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function expandWorkspace(root, pattern) {
  pattern = pattern.replace(/^\.\//, '').replace(/\/$/, '');
  if (pattern.startsWith('!')) return [];
  const parts = pattern.split('/');
  let dirs = [root];
  for (const part of parts) {
    const next = [];
    for (const d of dirs) {
      if (part === '**') {
        const stack = [d];
        while (stack.length) {
          const cur = stack.pop();
          next.push(cur);
          for (const e of safeReaddir(cur)) if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) stack.push(path.join(cur, e.name));
        }
      } else if (part.includes('*')) {
        const re = new RegExp('^' + part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
        for (const e of safeReaddir(d)) if (e.isDirectory() && re.test(e.name)) next.push(path.join(d, e.name));
      } else if (isDir(path.join(d, part))) next.push(path.join(d, part));
    }
    dirs = next;
  }
  return dirs;
}

// Repos with several packages but no workspaces config: find package.json files
// up to three levels deep, skipping examples, fixtures and tests.
const NOT_PACKAGES = /^(node_modules|examples?|test|tests|__tests__|fixtures?|e2e|demos?|templates?|benchmarks?|bench|dist|build|vendor|docs?)$/;
function nestedPackageDirs(root) {
  const out = [];
  const stack = [['', 0]];
  while (stack.length) {
    const [rel, depth] = stack.pop();
    if (depth >= 3) continue;
    for (const e of safeReaddir(path.join(root, rel))) {
      if (!e.isDirectory() || e.name.startsWith('.') || NOT_PACKAGES.test(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (isFile(path.join(root, r, 'package.json'))) out.push(r);
      else stack.push([r, depth + 1]);
    }
  }
  return out;
}

function safeReaddir(d) { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } }

function nodePackage(dir) {
  const pj = readJson(path.join(dir, 'package.json'));
  if (!pj || !pj.name) return null;
  const bins = {};
  if (typeof pj.bin === 'string') bins[pj.name.replace(/^@[^/]+\//, '')] = path.resolve(dir, pj.bin);
  else if (pj.bin && typeof pj.bin === 'object') for (const [k, v] of Object.entries(pj.bin)) bins[k] = path.resolve(dir, v);
  return { name: pj.name, dir, version: pj.version || null, bins, scripts: pj.scripts || {}, private: !!pj.private };
}

// Tiny TOML reader: enough for [project], [project.scripts], [tool.poetry*].
export function readToml(text) {
  const out = {};
  let section = out;
  let pendingKey = null;
  let buf = '';
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (pendingKey) {
      buf += ' ' + line;
      if (line.includes(']')) { section[pendingKey] = parseTomlValue(buf); pendingKey = null; }
      continue;
    }
    if (!line || line.startsWith('#')) continue;
    const h = line.match(/^\[\s*([^\]]+?)\s*\]$/);
    if (h) {
      section = out;
      for (const k of h[1].split('.').map((s) => s.trim().replace(/^"|"$/g, ''))) section = section[k] ??= {};
      continue;
    }
    const kv = line.match(/^("[^"]+"|[\w.-]+)\s*=\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].replace(/^"|"$/g, '');
    if (kv[2].startsWith('[') && !kv[2].includes(']')) { pendingKey = key; buf = kv[2]; continue; }
    section[key] = parseTomlValue(kv[2]);
  }
  return out;
}

function parseTomlValue(v) {
  v = v.trim();
  if (/^".*"$|^'.*'$/.test(v)) return v.slice(1, -1);
  if (v.startsWith('[')) return [...v.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
  if (v === 'true' || v === 'false') return v === 'true';
  return v;
}

const PY_SKIP = new Set(['tests', 'test', 'docs', 'doc', 'examples', 'example', 'build', 'dist', 'venv', '.venv', 'node_modules', 'scripts', 'benchmarks']);

function pythonInfo(root) {
  const info = { modules: new Set(), dists: [], scripts: {}, paths: [] };
  const pyproject = isFile(path.join(root, 'pyproject.toml')) ? readToml(fs.readFileSync(path.join(root, 'pyproject.toml'), 'utf8')) : null;
  let distName = null;
  let version = null;
  if (pyproject) {
    const proj = pyproject.project || {};
    const poetry = pyproject.tool?.poetry || {};
    distName = proj.name || poetry.name || null;
    version = typeof proj.version === 'string' ? proj.version : (typeof poetry.version === 'string' ? poetry.version : null);
    Object.assign(info.scripts, proj.scripts || {}, poetry.scripts || {});
  } else if (isFile(path.join(root, 'setup.py'))) {
    const s = fs.readFileSync(path.join(root, 'setup.py'), 'utf8');
    distName = s.match(/\bname\s*=\s*["']([^"']+)["']/)?.[1] || null;
    version = s.match(/\bversion\s*=\s*["']([^"']+)["']/)?.[1] || null;
  }
  if (distName) info.dists.push({ name: distName, version });
  for (const base of [path.join(root, 'src'), root]) {
    if (!isDir(base)) continue;
    let found = false;
    for (const e of safeReaddir(base)) {
      if (e.isDirectory() && !PY_SKIP.has(e.name) && !e.name.startsWith('.') && isFile(path.join(base, e.name, '__init__.py'))) {
        info.modules.add(e.name); found = true;
      }
    }
    if (distName) {
      const guess = distName.toLowerCase().replace(/[-.]/g, '_');
      if (isFile(path.join(base, guess + '.py'))) { info.modules.add(guess); found = true; }
    }
    if (found) info.paths.push(base);
  }
  return info;
}

function makeTargets(root) {
  for (const name of ['Makefile', 'makefile', 'GNUmakefile']) {
    const p = path.join(root, name);
    if (!isFile(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (/^%\s*:/m.test(text) || /^include\s/m.test(text)) return null; // can't reason reliably
    const targets = new Set();
    for (const m of text.matchAll(/^([A-Za-z0-9_.\-/ ]+?)\s*::?(?!=)/gm)) for (const t of m[1].split(/\s+/)) if (t) targets.add(t);
    return targets;
  }
  return null;
}

export function discoverProject(root) {
  const packages = [];
  const rootPkg = nodePackage(root);
  if (rootPkg) packages.push(rootPkg);
  const pj = readJson(path.join(root, 'package.json')) || {};
  let patterns = Array.isArray(pj.workspaces) ? pj.workspaces : (pj.workspaces?.packages || []);
  const pnpmWs = path.join(root, 'pnpm-workspace.yaml');
  if (isFile(pnpmWs)) {
    for (const m of fs.readFileSync(pnpmWs, 'utf8').matchAll(/^\s*-\s*["']?([^"'\n#]+?)["']?\s*$/gm)) patterns.push(m[1]);
  }
  if (!patterns.length) patterns = nestedPackageDirs(root);
  const seen = new Set([root]);
  for (const pat of patterns) {
    for (const dir of expandWorkspace(root, pat)) {
      if (seen.has(dir)) continue;
      seen.add(dir);
      const p = nodePackage(dir);
      if (p) packages.push(p);
    }
  }
  const scripts = new Set();
  const bins = {};
  for (const p of packages) {
    Object.keys(p.scripts).forEach((s) => scripts.add(s));
    Object.assign(bins, Object.fromEntries(Object.entries(p.bins).map(([k, v]) => [k, { kind: 'node', path: v }])));
  }
  const python = pythonInfo(root);
  for (const [k, v] of Object.entries(python.scripts)) if (typeof v === 'string') bins[k] ??= { kind: 'python', entry: v };
  return { root, packages, scripts, bins, python, make: makeTargets(root) };
}
