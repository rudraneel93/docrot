// Execute snippets and compare their stdout with documented output.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, errorSummary } from '../util.js';
import { pyCode } from './pyapi.js';

const RUNNABLE = new Set(['js', 'ts', 'py', 'pycon', 'sh']);
const OUTPUT_LANGS = new Set(['output', 'text', 'console']);

function stripTypesFlag() {
  const [maj, min] = process.versions.node.split('.').map(Number);
  if (maj > 23 || (maj === 23 && min >= 6)) return [];
  if (maj === 22 && min >= 6) return ['--experimental-strip-types', '--no-warnings'];
  if (maj === 23) return ['--experimental-strip-types', '--no-warnings'];
  return null;
}

// Decide which blocks run and attach expected output.
export function plan(doc, mode) {
  const blocks = doc.parsed.blocks;
  const jobs = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!RUNNABLE.has(b.lang) || b.directives.has('skip') || b.directives.has('ignore') || b.directives.has('no-run')) continue;
    const next = blocks[i + 1];
    const expect = next && (next.lang === 'output' || next.directives.has('output') || (next.lang === 'text' && /^output\b/i.test(next.info.split(/\s+/).slice(1).join(' ')))) ? next : null;
    const marked = b.directives.has('run') || b.directives.has('expect-error');
    const wanted = marked || !!expect || (mode === 'all' && b.lang !== 'sh');
    if (!wanted || mode === 'none') continue;
    jobs.push({ block: b, expect, index: i });
  }
  return jobs;
}

function chainCode(doc, block, family) {
  // `continue` blocks inherit the code of preceding blocks of the same language family.
  const blocks = doc.parsed.blocks;
  const idx = blocks.indexOf(block);
  const parts = [];
  let cur = idx;
  while (cur >= 0) {
    const b = blocks[cur];
    if (family(b.lang)) {
      parts.unshift(b);
      if (!b.directives.has('continue')) break;
    }
    cur--;
  }
  return parts;
}

export function matchOutput(actual, expected) {
  const norm = (s) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').trim().split('\n');
  const a = norm(actual);
  const e = norm(expected);
  // `...` on its own line matches any number of lines.
  const memo = new Map();
  const go = (i, j) => {
    const key = i * 100003 + j;
    if (memo.has(key)) return memo.get(key);
    let r;
    if (j === e.length) r = i === a.length;
    else if (e[j].trim() === '...') r = go(i, j + 1) || (i < a.length && go(i + 1, j));
    else r = i < a.length && lineMatch(a[i], e[j]) && go(i + 1, j + 1);
    memo.set(key, r);
    return r;
  };
  return go(0, 0);
}

function lineMatch(actual, expected) {
  if (!expected.includes('...')) return actual === expected;
  const re = new RegExp('^' + expected.split('...').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(actual);
}

export async function checkRun(ctx) {
  const { project, docs, report, workspace, config } = ctx;
  const tsFlags = stripTypesFlag();
  for (const doc of docs) {
    for (const job of plan(doc, config.run)) {
      const { block } = job;
      const jsFamily = (l) => l === 'js' || l === 'ts';
      const pyFamily = (l) => l === 'py' || l === 'pycon';
      let res;
      if (jsFamily(block.lang)) {
        const parts = chainCode(doc, block, jsFamily);
        const ts = parts.some((p) => p.lang === 'ts');
        if (ts && !tsFlags) { report({ file: doc.rel, line: block.line, rule: 'env', severity: 'warning', message: 'TypeScript snippets need Node >= 22.6 to run' }); continue; }
        const code = parts.map((p) => p.code).join('\n');
        const esm = /^\s*(import|export)\s/m.test(code) || /\bawait\b/.test(code) || !/\brequire\s*\(/.test(code);
        const file = workspace.file(ts ? (esm ? '.mts' : '.cts') : (esm ? '.mjs' : '.cjs'), code);
        res = await run(process.execPath, [...(ts ? tsFlags : []), file], { cwd: project.root, timeout: config.timeout, env: { NO_COLOR: '1', ...config.env } });
      } else if (pyFamily(block.lang)) {
        const parts = chainCode(doc, block, pyFamily);
        const code = parts.map((p) => pyCode(p)).join('\n');
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'docrot-')), 'snippet.py');
        fs.writeFileSync(file, code);
        res = await run(config.python, [file], { cwd: project.root, timeout: config.timeout, env: { PYTHONPATH: [...project.python.paths, project.root, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), ...config.env } });
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
      } else if (block.lang === 'sh') {
        if (!block.directives.has('run') && !block.directives.has('expect-error')) continue;
        res = await run(process.env.SHELL && !process.env.SHELL.endsWith('fish') ? process.env.SHELL : 'sh', ['-e', '-c', block.code], { cwd: project.root, timeout: config.timeout, env: config.env });
      } else continue;

      const expectError = block.directives.has('expect-error');
      if (res.timedOut) {
        report({ file: doc.rel, line: block.fenceLine, rule: 'run-failed', message: `Snippet timed out after ${config.timeout}ms` });
        continue;
      }
      if (expectError) {
        if (res.code === 0) report({ file: doc.rel, line: block.fenceLine, rule: 'run-failed', message: 'Snippet was expected to fail but exited successfully' });
        continue;
      }
      if (res.code !== 0) {
        report({ file: doc.rel, line: block.fenceLine, rule: 'run-failed', message: `Snippet exited with code ${res.code}:\n${errorSummary(res.stderr || res.stdout)}` });
        continue;
      }
      if (job.expect && !matchOutput(res.stdout, job.expect.code)) {
        report({
          file: doc.rel, line: job.expect.fenceLine, rule: 'output-mismatch',
          message: `Documented output differs from actual output.\n--- documented\n${job.expect.code.trim()}\n+++ actual\n${res.stdout.trim()}`,
        });
      }
    }
  }
}
