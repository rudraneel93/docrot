import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { globToRegExp } from './config.js';

function gitFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256e6 });
    return out.toString().split('\0').filter(Boolean);
  } catch { return null; }
}

function walk(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) stack.push(r); }
      else if (e.isFile()) out.push(r);
    }
  }
  return out;
}

export function findDocs(root, config, only = []) {
  const inc = config.include.map(globToRegExp);
  const exc = config.exclude.map(globToRegExp);
  let files = gitFiles(root) ?? walk(root);
  files = files.filter((f) => fs.existsSync(path.join(root, f)));
  if (only.length) {
    const prefixes = only.map((p) => path.relative(root, path.resolve(p)).split(path.sep).join('/'));
    files = files.filter((f) => prefixes.some((p) => p === '' || f === p || f.startsWith(p + '/')));
  }
  return files.filter((f) => inc.some((r) => r.test(f)) && !exc.some((r) => r.test(f))).sort();
}
