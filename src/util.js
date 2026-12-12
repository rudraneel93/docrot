import { spawn } from 'node:child_process';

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

export function run(cmd, args, { cwd, env, timeout = 10000, input } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e.message), timedOut: false });
      return;
    }
    const kill = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
    child.stdout.on('data', (b) => { if (stdout.length < 2e6) stdout += b; });
    child.stderr.on('data', (b) => { if (stderr.length < 2e6) stderr += b; });
    child.on('error', (e) => { stderr += String(e.message); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: timedOut ? -1 : code, stdout, stderr, timedOut }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

export function tail(text, n = 6) {
  return text.trim().split('\n').slice(-n).join('\n');
}

// The most informative line(s) of a failed process's stderr.
export function errorSummary(text) {
  const lines = text.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  if (!lines.length) return '';
  if (lines.some((l) => l.startsWith('Traceback'))) {
    const last = lines.length - 1;
    const loc = [...lines].reverse().find((l) => /^\s*File "/.test(l));
    return [loc?.trim(), lines[last]].filter(Boolean).join('\n');
  }
  const i = lines.findIndex((l) => /^\s*(?:Uncaught\s+)?[\w$.]*(?:Error|Exception)\b(?:\s*\[[\w_]+\])?:/.test(l) && !/^\s+at\s/.test(l));
  if (i >= 0) return lines[i].trim().replace(/\s+(?:imported from|in)\s+\/\S+.*$/, '');
  return lines.filter((l) => !/^\s+at\s|^Node\.js v/.test(l)).slice(-4).join('\n');
}
