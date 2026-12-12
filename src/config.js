import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_RULES = {
  'broken-link': 'error',
  'broken-anchor': 'error',
  'missing-export': 'error',
  'missing-member': 'error',
  'unresolvable-import': 'error',
  'unknown-flag': 'error',
  'unknown-script': 'error',
  'unknown-make-target': 'error',
  'run-failed': 'error',
  'output-mismatch': 'error',
  'stale-version': 'warning',
  env: 'warning',
};

export const DEFAULT_EXCLUDE = [
  '**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/vendor/**', '**/.venv/**', '**/venv/**',
  '**/site-packages/**', '**/.next/**', '**/coverage/**', '**/target/**', '.docrot-tmp/**',
  '**/CHANGELOG*', '**/HISTORY*', '**/CHANGES*', '**/RELEASE_NOTES*', '**/.changeset/**',
];

export function loadConfig(root, file) {
  const candidates = file ? [path.resolve(file)] : ['.docrot.json', 'docrot.config.json'].map((f) => path.join(root, f));
  let user = {};
  for (const c of candidates) {
    if (fs.existsSync(c)) { user = JSON.parse(fs.readFileSync(c, 'utf8')); break; }
  }
  const pj = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; } })();
  if (!Object.keys(user).length && pj.docrot) user = pj.docrot;
  const rules = { ...DEFAULT_RULES };
  for (const [k, v] of Object.entries(user.rules || {})) rules[k] = v === 'warn' ? 'warning' : v;
  return {
    include: user.include || ['**/*.md', '**/*.mdx', '**/*.markdown'],
    exclude: [...DEFAULT_EXCLUDE, ...(user.exclude || [])],
    run: user.run || 'marked',
    timeout: user.timeout || 15000,
    python: user.python || process.env.DOCROT_PYTHON || 'python3',
    env: user.env || {},
    rules,
    checks: { links: true, js: true, python: true, cli: true, versions: true, run: true, ...(user.checks || {}) },
  };
}

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
