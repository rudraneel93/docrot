import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { check } from '../src/index.js';
import { parseMarkdown, slugify } from '../src/markdown.js';
import { matchOutput } from '../src/checks/run.js';
import { verifyLicense, licenseGate } from '../src/license.js';
import { parseJsImports } from '../src/checks/jsapi.js';
import { parsePyImports } from '../src/checks/pyapi.js';

const fixture = (name) => fileURLToPathSafe(new URL(`./fixtures/${name}`, import.meta.url));
function fileURLToPathSafe(u) { return decodeURIComponent(u.pathname); }
const BIN = fileURLToPathSafe(new URL('../bin/docrot.js', import.meta.url));
const keyOf = (f) => `${f.line}:${f.rule}`;

test('drifted fixture: every planted drift is found, nothing else', async () => {
  const r = await check({ cwd: fixture('drifted') });
  const got = r.findings.filter((f) => f.file === 'README.md').map(keyOf).sort();
  const want = [
    '6:stale-version', '8:unknown-script', '10:unknown-make-target', '12:unknown-flag', '13:unknown-flag',
    '17:broken-link', '18:broken-anchor', '23:missing-export', '25:unresolvable-import', '31:missing-member',
    '33:missing-member', '37:missing-export', '46:output-mismatch', '63:missing-export', '66:missing-member',
    '67:unresolvable-import',
  ].sort();
  assert.deepEqual(got, want);
  assert.equal(r.findings.filter((f) => f.file !== 'README.md').length, 0);
  assert.equal(r.counts.warnings, 1);
});

test('clean fixture: zero findings, including a non-runnable fragment', async () => {
  const r = await check({ cwd: fixture('clean') });
  assert.deepEqual(r.findings, []);
});

test('scratch workspace is removed and repo files are untouched', async () => {
  const root = fixture('drifted');
  const before = fs.readdirSync(root).sort();
  await check({ cwd: root });
  assert.deepEqual(fs.readdirSync(root).sort(), before);
  assert.ok(!fs.existsSync(path.join(root, '.docrot-tmp')));
});

test('--no-exec runs only static checks', async () => {
  const r = await check({ cwd: fixture('drifted'), noExec: true });
  const rules = new Set(r.findings.map((f) => f.rule));
  for (const banned of ['missing-export', 'missing-member', 'output-mismatch', 'unknown-flag', 'run-failed']) assert.ok(!rules.has(banned), banned);
  assert.ok(rules.has('broken-link') && rules.has('unknown-script') && rules.has('stale-version'));
});

test('rule overrides and inline directives', async () => {
  const r = await check({ cwd: fixture('drifted'), rules: { 'broken-link': 'off', 'stale-version': 'error' } });
  assert.ok(!r.findings.some((f) => f.rule === 'broken-link'));
  assert.equal(r.findings.find((f) => f.rule === 'stale-version').severity, 'error');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docrot-dir-'));
  fs.writeFileSync(path.join(dir, 'README.md'), '<!-- docrot: disable-next-line -->\n[a](missing.md)\n[b](also-missing.md)\n');
  const r2 = await check({ cwd: dir });
  assert.deepEqual(r2.findings.map(keyOf), ['3:broken-link']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('slugs follow GitHub rules', () => {
  assert.equal(slugify('Declaring _program_ variable'), 'declaring-program-variable');
  assert.equal(slugify('snake_case here'), 'snake_case-here');
  assert.equal(slugify('Use `foo()` & bar!'), 'use-foo--bar');
  const p = parseMarkdown('# A\n# A\nText\n===\n<a id="custom"></a>');
  assert.deepEqual([...p.anchors].sort(), ['a', 'a-1', 'custom', 'text']);
});

test('markdown: fences, directives, links outside code', () => {
  const p = parseMarkdown('<!-- docrot: run -->\n```js docrot:continue\nx\n```\n`[no](link.md)` [yes](y.md)\n````md\n[in](code.md)\n````\n');
  assert.equal(p.blocks.length, 2);
  assert.ok(p.blocks[0].directives.has('run') && p.blocks[0].directives.has('continue'));
  assert.deepEqual(p.links.map((l) => l.target), ['y.md']);
});

test('output matching supports ... wildcards', () => {
  assert.ok(matchOutput('a\nb\nc\n', 'a\n...\nc'));
  assert.ok(matchOutput('id: 123\n', 'id: ...'));
  assert.ok(!matchOutput('a\nb\n', 'a\nc'));
  assert.ok(matchOutput('x  \r\n', 'x'));
});

test('import parsers', () => {
  const js = parseJsImports(`import def, { a, b as c, type T } from 'p';\nimport * as ns from "p/sub";\nconst { d, e: f } = require('p');\nconst g = await import('p');`);
  const named = js.filter((i) => i.kind === 'named' || i.kind === 'cjs-named').map((i) => `${i.name}>${i.local}`);
  assert.deepEqual(named, ['a>a', 'b>c', 'd>d', 'e>f']);
  assert.ok(js.some((i) => i.kind === 'namespace' && i.local === 'ns'));
  assert.ok(js.some((i) => i.kind === 'default' && i.local === 'def'));
  const py = parsePyImports('from pkg.sub import (\n  a,\n  b as c,\n)\nimport pkg.x as y, other');
  assert.deepEqual(py.map((i) => `${i.module}:${i.path.join('.')}>${i.local}`), ['pkg.sub:a>a', 'pkg.sub:b>c', 'pkg.x:>y', 'other:>other']);
});

test('license keys: valid, expired, wrong owner, tampered', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const mint = (obj) => {
    const p = Buffer.from(JSON.stringify(obj)).toString('base64url');
    return `docrot_${p}.${crypto.sign(null, Buffer.from(p), privateKey).toString('base64url')}`;
  };
  const key = mint({ sub: 'acme', plan: 'pro', exp: '2099-01-01' });
  assert.ok(verifyLicense(key, 'ACME', new Date(), pub).ok);
  assert.match(verifyLicense(key, 'other', new Date(), pub).reason, /not other/);
  assert.match(verifyLicense(mint({ sub: 'acme', exp: '2000-01-01' }), 'acme', new Date(), pub).reason, /expired/);
  const [head, sig] = key.split('.');
  const tampered = `docrot_${Buffer.from(JSON.stringify({ sub: 'evil', exp: '2099-01-01' })).toString('base64url')}.${sig}`;
  assert.equal(verifyLicense(tampered, 'evil', new Date(), pub).ok, false);
  assert.equal(verifyLicense(head, 'acme', new Date(), pub).ok, false);
  assert.equal(verifyLicense(key, 'acme').ok, false, 'a key from a different signer is rejected by the real public key');
});

test('license gate: only private repos in CI need Pro', () => {
  assert.equal(licenseGate({}).required, false);
  assert.equal(licenseGate({ GITHUB_ACTIONS: 'true', DOCROT_REPO_PRIVATE: 'false' }).required, false);
  const g = licenseGate({ GITHUB_ACTIONS: 'true', DOCROT_REPO_PRIVATE: 'true', GITHUB_REPOSITORY: 'acme/app' });
  assert.equal(g.required, true);
  assert.equal(g.licensed, false);
});

test('CLI exit codes and GitHub annotations', () => {
  const env = { ...process.env, GITHUB_ACTIONS: '', CI: '' };
  const bad = spawnSync(process.execPath, [BIN, '-C', fixture('drifted')], { env, encoding: 'utf8' });
  assert.equal(bad.status, 1, bad.stderr);
  const good = spawnSync(process.execPath, [BIN, '-C', fixture('clean')], { env, encoding: 'utf8' });
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const gh = spawnSync(process.execPath, [BIN, '-C', fixture('drifted'), '--no-exec'], { env: { ...env, GITHUB_ACTIONS: 'true', DOCROT_REPO_PRIVATE: 'false', GITHUB_STEP_SUMMARY: '' }, encoding: 'utf8' });
  assert.equal(gh.status, 1);
  assert.match(gh.stdout, /^::error file=README\.md,line=17,title=docrot%3A broken-link::/m);
  const priv = spawnSync(process.execPath, [BIN, '-C', fixture('drifted'), '--no-exec'], { env: { ...env, GITHUB_ACTIONS: 'true', DOCROT_REPO_PRIVATE: 'true', GITHUB_REPOSITORY: 'acme/app', GITHUB_STEP_SUMMARY: '' }, encoding: 'utf8' });
  assert.equal(priv.status, 0);
  assert.match(priv.stdout, /::notice title=docrot Pro::/);
  const usage = spawnSync(process.execPath, [BIN, '--bogus'], { env, encoding: 'utf8' });
  assert.equal(usage.status, 2);
});

test('init writes config, workflow and gitignore entry', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docrot-init-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"x","scripts":{"build":"tsc"}}');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  const r = spawnSync(process.execPath, [BIN, 'init', '-C', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const wf = fs.readFileSync(path.join(dir, '.github/workflows/docrot.yml'), 'utf8');
  assert.match(wf, /npm ci/);
  assert.match(wf, /npm run build/);
  assert.ok(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').includes('.docrot-tmp/'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wordmark: six rows, DOC intact, ROT decays deterministically', async () => {
  const { wordmark, renderWordmark } = await import('../src/banner.js');
  const a = wordmark();
  assert.equal(a.length, 6);
  const plain = renderWordmark({ color: false });
  assert.ok(plain.every((l) => l.startsWith(['██████╗  ██████╗  ██████╗', '██╔══██╗██╔═══██╗██╔════╝', '██║  ██║██║   ██║██║', '██║  ██║██║   ██║██║', '██████╔╝╚██████╔╝╚██████╗', '╚═════╝  ╚═════╝  ╚═════╝'][plain.indexOf(l)])));
  assert.ok(plain.join('').match(/[░▒▓]/g).length > 5);
  assert.deepEqual(renderWordmark({ color: false }), plain);
});
