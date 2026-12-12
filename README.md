# docrot

**Fail CI when your docs drift from your code.**

You renamed a function, dropped a CLI flag, moved a file, shipped v3. Your README still says otherwise, and nobody notices until a user copies the example and it breaks. docrot reads your Markdown, checks every claim it can against the code that is actually in the repository, and fails the build when they disagree.

```console
$ npx docrot
README.md
    23  error  "subtract" is not exported by "acme-lib" (did you mean "add"?)  missing-export
    31  error  "destroy" does not exist on "Client" from "acme-lib"  missing-member
    12  error  `acme` does not document --colour in its --help output  unknown-flag
     8  error  package.json has no "deploy" script  unknown-script
    18  error  No heading for "#quickstart" in docs/guide.md  broken-anchor
    46  error  Documented output differs from actual output.  output-mismatch
     6  warn   Docs reference acme-lib 2.4.0, but the current version is 3.1.0  stale-version

✗ 6 error(s), 1 warning(s): 2 doc file(s), 8 code block(s), 6 link(s) checked
```

Zero dependencies. No config needed. Your code never leaves your machine or CI runner.

## What it catches

| Rule | Example |
|---|---|
| `missing-export` | `import { subtract } from 'your-lib'` when `subtract` was removed. Also Python `from your_pkg import x` |
| `missing-member` | `Client.destroy()` or `your_pkg.Greeter.goodbye` when the method no longer exists |
| `unresolvable-import` | `import 'your-lib/helpers'` that `exports` no longer allows; Python submodules that are gone |
| `unknown-flag` | `your-cli --colour` when `--help` no longer lists it (subcommands too) |
| `unknown-script` | `npm run deploy` with no `deploy` script in any workspace package |
| `unknown-make-target` | `make release` with no `release:` target |
| `broken-link` | `[guide](docs/old-guide.md)` pointing at a file that moved |
| `broken-anchor` | `[setup](#installation)` after the heading was renamed, including links into other Markdown files |
| `output-mismatch` | an example whose documented output no longer matches what it prints |
| `run-failed` | a snippet you marked as runnable that now throws |
| `stale-version` | `npm i your-lib@2` or `your-lib==2.1` when you're on v3 |

It understands JavaScript, TypeScript and Python projects, npm/pnpm/yarn workspaces, plain monorepos with several `package.json` files, `pyproject.toml`/`setup.py`, CLI entry points, and Makefiles. Type-only TypeScript exports (`interface`, `type`) are recognised, so they are not reported as missing.

## Quick start

```sh
npx docrot          # check every Markdown file in the repo
npx docrot init     # add .docrot.json and a GitHub Actions workflow
```

docrot imports your package to see what it exports, so build it first if your docs import compiled output (for example `npm run build`), and install Python dependencies for Python projects. If something can't be loaded, docrot warns and skips it rather than guessing.

## GitHub Actions

```yaml
name: docs
on:
  pull_request:
  push:
    branches: [main]
jobs:
  docrot:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: rudraneel93/docrot@v1
        with:
          license: ${{ secrets.DOCROT_LICENSE }}  # only needed for private repos
```

Problems show up as inline annotations on the pull request diff and as a table in the job summary.

## Running examples

By default docrot runs a snippet only when you ask it to, so fragments like `client.get(...)` never cause noise. A snippet runs when:

- it is followed by an `output` block, whose contents must match what it prints (a line containing only `...` matches any number of lines, and `...` inside a line matches any text), or
- it has a `<!-- docrot: run -->` comment above it, in which case it must exit successfully, or
- you pass `--run all`, which runs every JS, TS and Python snippet.

This README is checked by docrot in its own CI, so the example below really runs:

```js
import { check } from 'docrot';

const { counts } = await check({ cwd: 'test/fixtures/clean' });
console.log(counts);
```

```output
{ errors: 0, warnings: 0 }
```

Snippets run from the repository root, and they can import your own packages by name. TypeScript snippets run directly on Node 22.6 and later.

## Directives

Put an HTML comment directly above a code block, or after the language on the opening fence line (` ```js docrot:skip `):

| Directive | Effect |
|---|---|
| `<!-- docrot: skip -->` | ignore this block entirely |
| `<!-- docrot: run -->` | run this block; it must exit successfully |
| `<!-- docrot: expect-error -->` | run this block; it must fail |
| `<!-- docrot: continue -->` | prepend the previous block(s) of the same language when running |
| `<!-- docrot: output -->` | treat the next block as expected output (or use the `output` language) |
| `<!-- docrot: disable-next-line [rule...] -->` | silence findings on the next line |
| `<!-- docrot: disable [rule...] -->` | silence rules for the whole file |

## Configuration

`.docrot.json` (or a `"docrot"` key in `package.json`). Every field is optional:

```json
{
  "include": ["**/*.md", "**/*.mdx"],
  "exclude": ["docs/legacy/**"],
  "run": "marked",
  "timeout": 15000,
  "python": "python3",
  "env": { "API_URL": "http://localhost:3000" },
  "rules": { "stale-version": "error", "broken-anchor": "warn" }
}
```

Changelogs, `node_modules`, build output and virtualenvs are excluded automatically.

## CLI

```sh
docrot [paths...]            # limit to files or directories
docrot --run all             # execute every snippet
docrot --no-exec             # static checks only; never runs repository code
docrot --format json         # machine-readable output (also: pretty, github)
docrot --rule broken-link=warn
docrot --root packages/core  # check another directory
```

Exit codes: `0` clean, `1` errors found, `2` usage error.

Use `--no-exec` for workflows that check untrusted code, such as `pull_request_target`: it keeps the link, anchor, script, make-target and version checks but never imports or runs anything from the repository.

## Programmatic API

```js
import { check } from 'docrot';

const result = await check({ cwd: process.cwd(), run: 'none' });
for (const f of result.findings) console.log(`${f.file}:${f.line} ${f.rule} ${f.message}`);
```

## Pricing

docrot is **free for public repositories and for local use**, with every check included.

**docrot Pro** is for private repositories on CI: **$12/month or $120/year per GitHub organisation or user**, unlimited repos and seats. Without a key, docrot still runs in private repos and reports everything, but it won't fail the build.

Pro keys are verified offline. docrot makes no network calls and collects no telemetry. Add the key as a `DOCROT_LICENSE` repository or organisation secret.

<!-- TODO(before launch): replace with the real checkout link -->
Get a Pro key: _checkout link coming soon_.

## FAQ

**Does it run my code?** Only to find out what your packages export (it imports them, the same way your users do) and to run the snippets you mark. Use `--no-exec` to disable both.

**Will it flag pseudo-code?** No. Snippets are only executed when you opt in. The static checks only fire on concrete facts: a named import, a flag, a script name, a link.

**What about external links?** docrot checks links inside your repository. For external URLs, pair it with a link checker such as lychee.

## License

[Elastic License 2.0](LICENSE). You can use, copy and modify docrot freely, including at work. You may not offer it as a hosted service, or remove or circumvent the Pro license-key check.
