// Minimal, dependency-free Markdown scanner: fenced code blocks, directives,
// links, and heading anchors. Line numbers are 1-based.

const LANGS = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', node: 'js', jsx: 'jsx',
  ts: 'ts', typescript: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
  py: 'py', python: 'py', python3: 'py', py3: 'py', pycon: 'pycon',
  sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'console', shellsession: 'console', 'shell-session': 'console',
  json: 'json', jsonc: 'jsonc', json5: 'jsonc',
  output: 'output', text: 'text', txt: 'text', plaintext: 'text',
};

export function normLang(raw) {
  const l = raw.toLowerCase().replace(/^\{\.?|\}$/g, '').split(/[,{]/)[0];
  return LANGS[l] || l;
}

const DIRECTIVE_RE = /<!--\s*docrot\s*:?\s*([\s\S]*?)\s*-->/g;

function parseDirective(text) {
  const words = text.split(/[\s,]+/).filter(Boolean);
  return { name: (words[0] || '').toLowerCase(), args: words.slice(1) };
}

export function slugify(text) {
  const plain = text
    .replace(/<[^>]+>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .replace(/(^|[^\p{L}\p{N}])_+([^_]+?)_+(?=[^\p{L}\p{N}]|$)/gu, '$1$2')
    .trim()
    .toLowerCase();
  return plain.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
}

function stripInlineCode(line) {
  return line.replace(/(`+)[\s\S]*?\1/g, (m) => ' '.repeat(m.length));
}

const INLINE_LINK = /(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|(?:[^\s()]|\([^)\s]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REF_DEF = /^ {0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)/;
const HTML_LINK = /<(?:a|img|source|link)\b[^>]*?\s(?:href|src)\s*=\s*["']([^"']+)["']/gi;
const HTML_ID = /<[a-z][^>]*?\s(?:id|name)\s*=\s*["']([^"']+)["']/gi;

export function parseMarkdown(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  const links = [];
  const anchors = new Set();
  const slugCounts = new Map();
  const fileDisabled = new Set();
  let fileDisableAll = false;
  const lineDisabled = new Map(); // line -> Set(rule) | '*'
  let pending = [];
  let inComment = false;

  const addHeading = (raw) => {
    let slug = slugify(raw);
    const n = slugCounts.get(slug) || 0;
    slugCounts.set(slug, n + 1);
    if (n > 0) slug = `${slug}-${n}`;
    anchors.add(slug);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = !inComment && line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      const indent = fence[1].length;
      const marker = fence[2];
      const info = fence[3].trim();
      const start = i;
      const code = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
        code.push(indent ? lines[i].replace(new RegExp(`^ {0,${indent}}`), '') : lines[i]);
        i++;
      }
      const [rawLang = '', ...meta] = info.split(/\s+/);
      const directives = new Set();
      for (const d of pending) directives.add(d.name);
      for (const m of meta) if (m.startsWith('docrot:')) directives.add(m.slice(7).toLowerCase());
      blocks.push({
        lang: normLang(rawLang),
        rawLang,
        info,
        code: code.join('\n'),
        line: start + 2, // first line of code
        fenceLine: start + 1,
        endLine: i + 1,
        directives,
      });
      pending = [];
      continue;
    }

    // Directives (single- or multi-line HTML comments).
    let hadDirective = false;
    for (const m of line.matchAll(DIRECTIVE_RE)) {
      hadDirective = true;
      const d = parseDirective(m[1]);
      if (d.name === 'disable' || d.name === 'disable-file') {
        if (d.args.length === 0) fileDisableAll = true;
        d.args.forEach((a) => fileDisabled.add(a));
      } else if (d.name === 'disable-next-line') {
        lineDisabled.set(i + 2, d.args.length ? new Set(d.args) : '*');
      } else if (d.name === 'disable-line') {
        lineDisabled.set(i + 1, d.args.length ? new Set(d.args) : '*');
      } else {
        pending.push(d);
      }
    }

    // Track multi-line HTML comments so we don't scan their contents.
    const opens = (line.match(/<!--/g) || []).length;
    const closes = (line.match(/-->/g) || []).length;
    const wasInComment = inComment;
    if (opens > closes) inComment = true;
    else if (closes > opens) inComment = false;
    if (wasInComment || inComment) continue;

    const trimmed = line.trim();
    if (trimmed !== '' && !hadDirective && !/^<!--.*-->$/.test(trimmed)) pending = [];

    // Headings
    const atx = line.match(/^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (atx) addHeading(atx[1]);
    else if (
      trimmed !== '' && i + 1 < lines.length &&
      /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1]) &&
      !/^ {0,3}([-*+>|]|\d+[.)])\s/.test(line) && !line.includes('|')
    ) addHeading(trimmed);

    for (const m of line.matchAll(HTML_ID)) anchors.add(m[1]);

    // Links
    const scan = stripInlineCode(line);
    const ref = scan.match(REF_DEF);
    if (ref) links.push({ target: ref[2].replace(/^<|>$/g, ''), line: i + 1 });
    for (const m of scan.matchAll(INLINE_LINK)) links.push({ target: m[3].replace(/^<|>$/g, ''), line: i + 1, image: m[1] === '!' });
    for (const m of scan.matchAll(HTML_LINK)) links.push({ target: m[1], line: i + 1 });
  }

  return { blocks, links, anchors, fileDisabled, fileDisableAll, lineDisabled, lines };
}
