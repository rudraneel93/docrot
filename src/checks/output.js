// Compare program output with documented output (pure).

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
