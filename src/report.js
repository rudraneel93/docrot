import fs from 'node:fs';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = c(31), yellow = c(33), dim = c(2), bold = c(1), green = c(32);

export function formatPretty(result) {
  const out = [];
  const byFile = new Map();
  for (const f of result.findings) {
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  for (const [file, list] of byFile) {
    out.push(bold(file));
    for (const f of list.sort((a, b) => a.line - b.line)) {
      const sev = f.severity === 'error' ? red('error') : yellow('warn ');
      const [first, ...rest] = f.message.split('\n');
      out.push(`  ${dim(String(f.line).padStart(4))}  ${sev}  ${first}  ${dim(f.rule)}`);
      for (const r of rest) out.push(`              ${dim(r)}`);
    }
    out.push('');
  }
  const { errors, warnings } = result.counts;
  const n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  const summary = `${n(result.stats.files, 'doc file')}, ${n(result.stats.blocks, 'code block')}, ${n(result.stats.links, 'link')} checked`;
  if (!errors && !warnings) out.push(green('✓ ') + summary + green(' — docs match the code'));
  else out.push(`${errors ? red(`✗ ${n(errors, 'error')}`) : green('✓ 0 errors')}, ${yellow(n(warnings, 'warning'))} — ${summary}`);
  return out.join('\n');
}

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function formatGithub(result) {
  return result.findings.map((f) =>
    `::${f.severity === 'error' ? 'error' : 'warning'} file=${escProp(f.file)},line=${f.line},title=${escProp('docrot: ' + f.rule)}::${esc(f.message)}`
  ).join('\n');
}

export function writeStepSummary(result, path = process.env.GITHUB_STEP_SUMMARY) {
  if (!path) return;
  const { errors, warnings } = result.counts;
  const lines = [`## docrot: ${errors ? `❌ ${errors} error(s)` : '✅ docs match the code'}${warnings ? `, ${warnings} warning(s)` : ''}`, ''];
  if (result.findings.length) {
    lines.push('| | File | Rule | Problem |', '|---|---|---|---|');
    for (const f of result.findings.slice(0, 200)) {
      lines.push(`| ${f.severity === 'error' ? '❌' : '⚠️'} | \`${f.file}:${f.line}\` | ${f.rule} | ${f.message.split('\n')[0].replace(/\|/g, '\\|')} |`);
    }
  }
  lines.push('', `<sub>${result.stats.files} doc files · ${result.stats.blocks} code blocks · ${result.stats.links} links</sub>`, '');
  try { fs.appendFileSync(path, lines.join('\n')); } catch {}
}
