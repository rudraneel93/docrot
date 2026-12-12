// Pure JS import parsing and name suggestions (no Node APIs).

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
