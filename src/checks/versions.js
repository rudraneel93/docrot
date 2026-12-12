// Version pins in docs (install commands, CDN URLs, dependency snippets) that
// lag behind the package's current major version.
import { escapeRe } from '../util.js';

function parse(v) {
  const m = String(v).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return m ? [Number(m[1]), m[2] == null ? null : Number(m[2])] : null;
}

function compatible(doc, cur) {
  if (doc[0] !== cur[0]) return false;
  if (cur[0] === 0 && doc[1] != null && cur[1] != null && doc[1] !== cur[1]) return false;
  return true;
}

export function checkVersions(ctx) {
  const { project, docs, report } = ctx;
  const targets = [];
  for (const p of project.packages) {
    if (!p.version || p.private || !parse(p.version)) continue;
    const n = escapeRe(p.name);
    targets.push({ name: p.name, version: p.version, res: [
      new RegExp(`(?<![\\w@/.-])${n}@([~^]?v?\\d+(?:\\.\\d+){0,2})`, 'g'),
      new RegExp(`["']${n}["']\\s*:\\s*["'](?![<>=])[~^\\s]*v?(\\d+(?:\\.\\d+){0,2})`, 'g'),
    ] });
  }
  for (const d of project.python.dists) {
    if (!d.version || !parse(d.version)) continue;
    const n = d.name.split(/[-_.]/).map(escapeRe).join('[-_.]');
    targets.push({ name: d.name, version: d.version, res: [new RegExp(`(?<![\\w.-])${n}\\s*(?:===|==|~=)\\s*v?(\\d+(?:\\.\\d+){0,2})`, 'gi')] });
  }
  if (!targets.length) return;
  for (const doc of docs) {
    doc.parsed.lines.forEach((text, i) => {
      for (const t of targets) {
        const cur = parse(t.version);
        for (const re of t.res) {
          for (const m of text.matchAll(re)) {
            const v = parse(m[1]);
            if (!v || compatible(v, cur)) continue;
            const older = v[0] < cur[0] || (v[0] === cur[0] && (v[1] ?? 0) < (cur[1] ?? 0));
            report({
              file: doc.rel, line: i + 1, rule: 'stale-version',
              message: `Docs reference ${t.name} ${m[1]}, but the current version is ${t.version}${older ? '' : ' (docs are ahead of the package)'}`,
            });
          }
        }
      }
    });
  }
}
