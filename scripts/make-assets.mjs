// Records the README demo from docrot's real output: node scripts/make-assets.mjs
// It runs docrot on test/fixtures/drifted and turns the actual findings into an
// animated terminal SVG (CSS keyframes, which GitHub plays inside <img>).
import fs from 'node:fs';
import { check } from '../src/index.js';
import { formatPretty } from '../src/report.js';
import { wordmark } from '../src/banner.js';

const OUT = new URL('../assets/', import.meta.url);
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
fs.mkdirSync(OUT, { recursive: true });

const C = {
  bg: '#101214', border: '#2a2e33', text: '#d4d4d4', dim: '#6e7681', prompt: '#8fa1b3',
  red: '#e06c75', yellow: '#d7af5f', green: '#98c379', rot: ['#d4d4d4', '#d7af87', '#d7875f', '#af5f00'],
};
const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace";
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fixture = new URL('../test/fixtures/drifted/', import.meta.url).pathname;
const result = await check({ cwd: fixture });
const report = formatPretty(result).split('\n'); // no colour: stdout is not a TTY here

// Colourise one line of docrot's pretty output into <tspan>s.
function colour(line) {
  let m = line.match(/^(\s+\d+)(\s+)(error|warn )(\s+)(.*?)(\s{2}[a-z-]+)$/);
  if (m) return `<tspan fill="${C.dim}">${esc(m[1])}</tspan>${m[2]}<tspan fill="${m[3] === 'error' ? C.red : C.yellow}">${m[3]}</tspan>${m[4]}${esc(m[5])}<tspan fill="${C.dim}">${esc(m[6])}</tspan>`;
  if (/^\s{10,}/.test(line)) return `<tspan fill="${C.dim}">${esc(line)}</tspan>`;
  if ((m = line.match(/^(✗ \d+ errors?)(, )(\d+ warnings?)(.*)$/))) return `<tspan fill="${C.red}">${esc(m[1])}</tspan>${m[2]}<tspan fill="${C.yellow}">${esc(m[3])}</tspan><tspan fill="${C.dim}">${esc(m[4])}</tspan>`;
  if (/^✓/.test(line)) return `<tspan fill="${C.green}">${esc(line)}</tspan>`;
  if (/^\S/.test(line)) return `<tspan font-weight="700">${esc(line)}</tspan>`;
  return esc(line);
}

// Double-line box drawing (╔ ═ ╗ ║ ╚ ╝) as strokes so the shadow joins seamlessly.
function boxPath(ch, x, y, w, h) {
  const cx = x + w / 2, cy = y + h / 2, o = 1.4;
  const L = x, R = x + w, T = y, B = y + h;
  const seg = {
    '═': [[L, cy - o, R, cy - o], [L, cy + o, R, cy + o]],
    '║': [[cx - o, T, cx - o, B], [cx + o, T, cx + o, B]],
    '╔': [[R, cy - o, cx - o, cy - o, cx - o, B], [R, cy + o, cx + o, cy + o, cx + o, B]],
    '╗': [[L, cy - o, cx + o, cy - o, cx + o, B], [L, cy + o, cx - o, cy + o, cx - o, B]],
    '╚': [[R, cy + o, cx - o, cy + o, cx - o, T], [R, cy - o, cx + o, cy - o, cx + o, T]],
    '╝': [[L, cy + o, cx + o, cy + o, cx + o, T], [L, cy - o, cx - o, cy - o, cx - o, T]],
  }[ch];
  if (!seg) return '';
  const d = seg.map((pts) => 'M' + pts.map((v) => v.toFixed(2)).reduce((a, v, i) => a + (i % 2 ? ',' : i ? ' L' : '') + v, '')).join(' ');
  return `<path d="${d}" fill="none" stroke="${C.dim}" stroke-width="0.9"/>`;
}

// ░ ▒ ▓ as 2×2 ordered-dither patterns in the decay colours.
const DITHER = `<defs>
${[1, 2, 3].map((k) => {
  const on = { 1: [[0, 0], [1, 1], [1, 0]], 2: [[0, 0], [1, 1]], 3: [[0, 0]] }[k];
  return `<pattern id="rot${4 - k}" width="3" height="3" patternUnits="userSpaceOnUse">${on.map(([a, b]) => `<rect x="${a * 1.5}" y="${b * 1.5}" width="1.5" height="1.5" fill="${C.rot[4 - k]}"/>`).join('')}</pattern>`;
}).join('\n')}
</defs>`;

function terminal() {
  const FS = 12.5, LH = 18, CW = 7.53, X = 20, W = 1000;
  const T = 16;
  const pct = (t) => ((t / T) * 100).toFixed(2);
  const css = [];
  const body = [];
  let y = 34;
  let n = 0;
  const END = T - 0.8;
  const show = (start, end = END) => {
    const cls = `l${n++}`;
    css.push(`.${cls}{animation:${cls} ${T}s steps(1,end) infinite}@keyframes ${cls}{0%{opacity:0}${pct(start)}%{opacity:1}${pct(end)}%{opacity:0}100%{opacity:0}}`);
    return cls;
  };

  // 1. prompt + typed command
  const cmd = 'npx docrot';
  const cls = show(0);
  const px = X + '~/acme-lib $ '.length * CW;
  const typeStart = 0.5, typeDur = 0.7;
  css.push(`.cov{animation:cov ${T}s infinite}@keyframes cov{0%,${pct(typeStart)}%{transform:translateX(0);animation-timing-function:steps(${cmd.length},end)}${pct(typeStart + typeDur)}%,100%{transform:translateX(${(cmd.length * CW + 10).toFixed(1)}px)}}`);
  body.push(`<g class="${cls}"><text x="${X}" y="${y}" xml:space="preserve"><tspan fill="${C.prompt}">~/acme-lib</tspan><tspan fill="${C.dim}"> $ </tspan>${cmd}</text>
<rect class="cov" x="${px.toFixed(1)}" y="${y - 13}" width="${(cmd.length * CW + 10).toFixed(1)}" height="17" fill="${C.bg}"/></g>`);
  y += LH * 1.6;

  // 2. the wordmark, drawn as pixel art from the same cells the CLI prints
  let t = typeStart + typeDur + 0.35;
  const CWW = 7.6, RH = 14;
  const x0 = X + 2 * CW;
  y -= 11;
  for (const cells of wordmark()) {
    const c = show(t);
    const parts = [];
    // merge runs of identical fills so there are no anti-aliasing seams
    let i = 0;
    while (i < cells.length) {
      const ch = cells[i].ch;
      if (ch === '█' || '░▒▓'.includes(ch)) {
        let j = i;
        while (j < cells.length && cells[j].ch === ch) j++;
        const fill = ch === '█' ? C.text : `url(#rot${'░▒▓'.indexOf(ch) + 1})`;
        parts.push(`<rect x="${(x0 + i * CWW).toFixed(2)}" y="${(y - 0.3).toFixed(2)}" width="${((j - i) * CWW + 0.3).toFixed(2)}" height="${RH + 0.6}" fill="${fill}" shape-rendering="crispEdges"/>`);
        i = j;
      } else {
        if (ch !== ' ') parts.push(boxPath(ch, x0 + i * CWW, y, CWW, RH));
        i++;
      }
    }
    body.push(`<g class="${c}">${parts.join('')}</g>`);
    y += RH;
    t += 0.06;
  }
  y += 11;
  y += LH * 0.7;
  body.push(`<text class="${show(t)}" x="${X + 2 * CW}" y="${y}" fill="${C.dim}" xml:space="preserve">docs that drift fail the build · v${VERSION}</text>`);
  y += LH * 1.6;

  // 3. spinner stages, all on one line
  const stages = ['reading markdown', 'following links and anchors', 'importing your packages', 'importing your python modules', 'asking your CLIs for --help', 'running documented examples'];
  const frames = ['░', '▒', '▓', '█', '▓', '▒'];
  t += 0.4;
  const spinY = y;
  stages.forEach((s, i) => {
    const start = t + i * 0.32;
    const c = show(start, start + 0.32);
    body.push(`<text class="${c}" x="${X + 2 * CW}" y="${spinY}" xml:space="preserve"><tspan fill="${C.rot[2]}">${frames[i % frames.length]}</tspan><tspan fill="${C.dim}"> ${esc(s)}…</tspan></text>`);
  });
  t += stages.length * 0.32;

  // 4. the real report, streamed quickly
  y = spinY;
  for (const line of report) {
    if (line !== '') body.push(`<text class="${show(t)}" x="${X}" y="${y}" xml:space="preserve">${colour(line)}</text>`);
    y += LH;
    t += 0.05;
  }
  const H = Math.round(y + 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="docrot running on a repository whose docs have drifted (real output)">
<title>docrot running on a repository whose docs have drifted (real output)</title>
<style>
text{font-family:${MONO};font-size:${FS}px;fill:${C.text}}
${css.join('\n')}
@media (prefers-reduced-motion: reduce){*{animation:none!important;opacity:1!important}.cov{display:none}}
</style>
${DITHER}
<rect width="${W}" height="${H}" rx="6" fill="${C.bg}"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="6" fill="none" stroke="${C.border}"/>
${body.join('\n')}
</svg>
`;
}

for (const old of ['banner.svg', 'how-it-works.svg', 'pull-request.svg', 'setup.svg', 'terminal.svg']) fs.rmSync(new URL(old, OUT), { force: true });
fs.writeFileSync(new URL('demo.svg', OUT), terminal());
console.log(`wrote assets/demo.svg from ${result.findings.length} real findings`);
