// The docrot wordmark: ANSI-shadow letters whose right side decays to ░▒▓,
// plus a small stage spinner for interactive terminals.

const LETTERS = {
  D: ['██████╗ ', '██╔══██╗', '██║  ██║', '██║  ██║', '██████╔╝', '╚═════╝ '],
  O: [' ██████╗ ', '██╔═══██╗', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],
  C: [' ██████╗', '██╔════╝', '██║     ', '██║     ', '╚██████╗', ' ╚═════╝'],
  R: ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔══██╗', '██║  ██║', '╚═╝  ╚═╝'],
  T: ['████████╗', '╚══██╔══╝', '   ██║   ', '   ██║   ', '   ██║   ', '   ╚═╝   '],
};

// Deterministic pseudo-random so the rot pattern is the same every run.
function rand(i) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function wordmark() {
  const rows = Array.from({ length: 6 }, (_, r) => [...'DOCROT'].map((ch) => LETTERS[ch][r]).join(''));
  const width = rows[0].length;
  const rotStart = LETTERS.D[0].length + LETTERS.O[0].length + LETTERS.C[0].length; // "ROT" decays
  return rows.map((row, r) => [...row].map((ch, c) => {
    if (ch !== '█' || c < rotStart) return { ch, rot: 0 };
    const p = (c - rotStart) / (width - rotStart); // 0 → 1 across the decay zone
    const n = rand(r * 97 + c);
    if (n < p * 0.32) return { ch: '░', rot: 3 };
    if (n < p * 0.58) return { ch: '▒', rot: 2 };
    if (n < p * 0.85) return { ch: '▓', rot: 1 };
    return { ch, rot: 0 };
  }));
}

export function renderWordmark({ color = true } = {}) {
  const ACCENT = ['', '\x1b[38;5;180m', '\x1b[38;5;173m', '\x1b[38;5;130m'];
  return wordmark().map((cells) => cells.map(({ ch, rot }) => (color && rot ? ACCENT[rot] + ch + '\x1b[0m' : ch)).join('').trimEnd());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function printBanner(version, out = process.stdout) {
  const lines = renderWordmark();
  out.write('\n');
  for (const l of lines) { out.write('  ' + l + '\n'); await sleep(28); }
  out.write(`\n  \x1b[2mdocs that drift fail the build · v${version}\x1b[0m\n\n`);
}

const FRAMES = ['░', '▒', '▓', '█', '▓', '▒'];
const STAGES = {
  scan: 'reading markdown', links: 'following links and anchors', versions: 'comparing version pins',
  js: 'importing your packages', python: 'importing your python modules', cli: 'asking your CLIs for --help',
  run: 'running documented examples',
};

export function spinner(out = process.stdout) {
  let i = 0;
  let label = '';
  const draw = () => out.write(`\r\x1b[2K  \x1b[38;5;173m${FRAMES[i++ % FRAMES.length]}\x1b[0m \x1b[2m${label}…\x1b[0m`);
  const timer = setInterval(draw, 90);
  return {
    stage(name) { label = STAGES[name] || name; draw(); },
    stop() { clearInterval(timer); out.write('\r\x1b[2K'); },
  };
}
