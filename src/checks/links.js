import fs from 'node:fs';
import path from 'node:path';

const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };

export function checkLinks(ctx) {
  const { project, docs, report, parseDoc } = ctx;
  for (const doc of docs) {
    for (const link of doc.parsed.links) {
      let target = link.target.trim();
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue; // external / mailto / data
      if (/\{\{|\$\{|%7B%7B/.test(target)) continue; // templated
      let [p, hash] = target.split('#');
      p = p.split('?')[0];
      try { p = decodeURIComponent(p); } catch {}
      if (!p) {
        if (hash && !hasAnchor(doc.parsed.anchors, hash)) {
          report({ file: doc.rel, line: link.line, rule: 'broken-anchor', message: `No heading for "#${hash}" in this file` });
        }
        continue;
      }
      const abs = p.startsWith('/') ? path.join(project.root, p) : path.resolve(path.dirname(doc.abs), p);
      if (!abs.startsWith(project.root)) continue;
      if (!exists(abs)) {
        report({ file: doc.rel, line: link.line, rule: 'broken-link', message: `Link target "${p}" does not exist` });
        continue;
      }
      if (hash && /\.(md|mdx|markdown)$/i.test(abs)) {
        const other = parseDoc(abs);
        if (other && !hasAnchor(other.anchors, hash)) {
          report({ file: doc.rel, line: link.line, rule: 'broken-anchor', message: `No heading for "#${hash}" in ${path.relative(project.root, abs)}` });
        }
      }
    }
  }
}

function hasAnchor(anchors, hash) {
  if (/^L\d+(-L\d+)?$/.test(hash)) return true; // GitHub line anchors
  let h = hash;
  try { h = decodeURIComponent(hash); } catch {}
  if (anchors.has(h) || anchors.has(h.toLowerCase())) return true;
  // Lenient fallback: renderers differ on punctuation (CJK, emoji, backticks).
  const loose = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const l = loose(h);
  for (const a of anchors) if (loose(a) === l) return true;
  return false;
}
