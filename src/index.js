// docrot: fail CI when your docs drift from your code.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { findDocs } from './files.js';
import { parseMarkdown } from './markdown.js';
import { discoverProject } from './project.js';
import { Workspace } from './workspace.js';
import { checkLinks } from './checks/links.js';
import { checkJsApi } from './checks/jsapi.js';
import { checkPyApi } from './checks/pyapi.js';
import { checkCli } from './checks/cli.js';
import { checkVersions } from './checks/versions.js';
import { checkRun } from './checks/run.js';

/**
 * Check the docs in a repository against its code.
 * @param {object} [options]
 * @param {string} [options.cwd] repository root (default: process.cwd())
 * @param {string[]} [options.paths] limit to these files/directories
 * @param {'none'|'marked'|'all'} [options.run] which snippets to execute
 * @param {string} [options.config] path to a config file
 * @returns {Promise<{findings: object[], counts: {errors: number, warnings: number}, stats: object}>}
 */
export async function check(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const config = loadConfig(root, options.config);
  if (options.run) config.run = options.run;
  if (options.timeout) config.timeout = options.timeout;
  if (options.noExec) Object.assign(config.checks, { js: false, python: false, run: false, cliHelp: false });
  for (const [k, v] of Object.entries(options.rules || {})) config.rules[k] = v === 'warn' ? 'warning' : v;

  const project = discoverProject(root);
  const cache = new Map();
  const parseDoc = (abs) => {
    if (!cache.has(abs)) {
      try { cache.set(abs, parseMarkdown(fs.readFileSync(abs, 'utf8'))); } catch { cache.set(abs, null); }
    }
    return cache.get(abs);
  };
  const docs = findDocs(root, config, (options.paths || []).map((p) => path.resolve(root, p))).map((rel) => {
    const abs = path.join(root, rel);
    return { rel, abs, parsed: parseDoc(abs) };
  }).filter((d) => d.parsed);
  const byRel = new Map(docs.map((d) => [d.rel, d]));

  const findings = [];
  const seen = new Set();
  const report = (f) => {
    const doc = byRel.get(f.file);
    const level = config.rules[f.rule] ?? 'error';
    if (level === 'off') return;
    if (doc) {
      const p = doc.parsed;
      if (p.fileDisableAll || p.fileDisabled.has(f.rule)) return;
      const ld = p.lineDisabled.get(f.line);
      if (ld === '*' || (ld && ld.has(f.rule))) return;
      // block-level `disable-next` / `allow` directives
      const block = p.blocks.find((b) => f.line >= b.fenceLine && f.line <= b.endLine);
      if (block && (block.directives.has('allow-' + f.rule))) return;
    }
    const severity = f.severity === 'warning' && level === 'error' ? 'warning' : level;
    const key = `${f.file}:${f.line}:${f.rule}:${f.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ file: f.file, line: f.line, severity, rule: f.rule, message: f.message });
  };

  const workspace = new Workspace(project);
  const ctx = { project, docs, report, parseDoc, workspace, config };
  const stage = (name) => options.onStage?.(name);
  try {
    if (config.checks.links) { stage('links'); checkLinks(ctx); }
    if (config.checks.versions) { stage('versions'); checkVersions(ctx); }
    if (config.checks.js) { stage('js'); await checkJsApi(ctx); }
    if (config.checks.python) { stage('python'); await checkPyApi(ctx); }
    if (config.checks.cli) { stage('cli'); await checkCli(ctx); }
    if (config.checks.run) { stage('run'); await checkRun(ctx); }
  } finally {
    workspace.dispose();
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const counts = {
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
  };
  const stats = {
    files: docs.length,
    blocks: docs.reduce((n, d) => n + d.parsed.blocks.length, 0),
    links: docs.reduce((n, d) => n + d.parsed.links.length, 0),
  };
  return { findings, counts, stats, project: { packages: project.packages.map((p) => p.name), pythonModules: [...project.python.modules] } };
}

export { verifyLicense } from './license.js';
