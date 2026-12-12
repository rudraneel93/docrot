// Pure text helpers (no Node APIs) shared by the CLI and the browser playground.

// Blank out comments and string contents while preserving offsets and newlines.
export function stripJs(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  const blank = (ch) => (ch === '\n' ? '\n' : ' ');
  while (i < n) {
    const c = code[i];
    const d = code[i + 1];
    if (c === '/' && d === '/') { while (i < n && code[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) { out += blank(code[i]); i++; }
      if (i < n) { out += '  '; i += 2; }
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      out += ' '; i++;
      while (i < n && code[i] !== c) {
        if (code[i] === '\\') { out += ' ' + blank(code[i + 1] ?? ' '); i += 2; continue; }
        if (c !== '`' && code[i] === '\n') break;
        out += blank(code[i]); i++;
      }
      if (i < n) { out += ' '; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

export function stripPy(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  const blank = (ch) => (ch === '\n' ? '\n' : ' ');
  while (i < n) {
    const c = code[i];
    if (c === '#') { while (i < n && code[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '"' || c === "'") {
      const triple = code.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      out += ' '.repeat(q.length); i += q.length;
      while (i < n && !code.startsWith(q, i)) {
        if (code[i] === '\\') { out += ' ' + blank(code[i + 1] ?? ' '); i += 2; continue; }
        if (!triple && code[i] === '\n') break;
        out += blank(code[i]); i++;
      }
      if (i < n && code.startsWith(q, i)) { out += ' '.repeat(q.length); i += q.length; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

export function lineAt(code, offset) {
  let n = 0;
  for (let i = 0; i < offset && i < code.length; i++) if (code[i] === '\n') n++;
  return n;
}

export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
