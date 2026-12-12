<p>
  <a href="https://github.com/rudraneel93/docrot/actions/workflows/ci.yml"><img alt="ci" src="https://img.shields.io/github/actions/workflow/status/rudraneel93/docrot/ci.yml?branch=main&style=flat-square&label=ci"></a>
  <a href="https://www.npmjs.com/package/docrot"><img alt="npm" src="https://img.shields.io/npm/v/docrot?style=flat-square&color=af5f00&label=npm"></a>
  <img alt="node" src="https://img.shields.io/badge/node-%3E%3D20-555?style=flat-square">
  <img alt="dependencies" src="https://img.shields.io/badge/dependencies-0-555?style=flat-square">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-Elastic--2.0-555?style=flat-square"></a>
  <a href="https://github.com/rudraneel93/docrot/actions/workflows/ci.yml"><img alt="docs checked by docrot" src="https://img.shields.io/badge/docs-checked%20by%20docrot-af5f00?style=flat-square"></a>
</p>

# docrot

Your README says `import { subtract } from 'acme'`. You deleted `subtract` in March. Nobody noticed until a user copied the example.

docrot reads your Markdown, checks every concrete claim in it against the code that actually exists in the repository, and fails CI when they disagree.

<img src="assets/demo.svg" alt="docrot running on a repository whose docs have drifted" width="100%">

<sub>That is real output: `node scripts/make-assets.mjs` runs docrot on [`test/fixtures/drifted`](test/fixtures/drifted) and records what it prints.</sub>

**[Try it in the browser →](https://rudraneel93.github.io/docrot/playground/)**: edit a README and the code side by side and watch drift get flagged as you type. The playground runs docrot's own parser, not a mock-up.

## How it works

docrot does not guess from text. It asks the repository:

```text
 what your docs claim                 what docrot asks                       result
 ───────────────────────────────      ───────────────────────────────────    ─────────────────────
 import { add } from 'acme'      ──▶  import('acme') and list its exports ──▶ ok
 Client.destroy()                ──▶  is "destroy" on the real Client?    ──▶ ✗ missing-member
 acme build --colour             ──▶  acme build --help                   ──▶ ✗ unknown-flag
 npm run deploy                  ──▶  package.json "scripts"              ──▶ ✗ unknown-script
 make release                    ──▶  Makefile targets                    ──▶ ✗ unknown-make-target
 [Setup](docs/guide.md#setup)    ──▶  the file, and its heading anchors   ──▶ ok
 npm i acme@2                    ──▶  package.json "version": "3.1.0"     ──▶ ✗ stale-version
 console.log(add(2, 3))  →  6    ──▶  run it, compare stdout              ──▶ ✗ output-mismatch
```

Only concrete facts are checked: a named import, a member access on something you imported, a flag, a script name, a link, a version pin, documented output. Pseudo-code and fragments such as `client.get(...)` are left alone, so a first run is quiet.

It understands JavaScript, TypeScript and Python projects: npm/pnpm/yarn workspaces, plain monorepos with several `package.json` files, `pyproject.toml` and `setup.py`, CLI entry points and Makefiles. Type-only TypeScript exports (`interface`, `type`) are recognised, so they are not reported as missing.

## Setup

```sh
npx docrot          # check every Markdown file in the repo, right now
npx docrot init     # add .docrot.json and .github/workflows/docrot.yml
```

```text
 local                     CI                                  pull request
 ─────                     ──                                  ────────────
 npx docrot  ───────────▶  npx docrot init  ───────────────▶  README.md:23  error  missing-export
 see what drifted          commit the workflow                 "subtract" is not exported by "acme"
                                                               ✗ check failed: fix the docs, or the code
```

The workflow it writes looks like this:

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

Findings appear as annotations on the changed lines of the pull request and as a table in the job summary.

docrot imports your package to see what it exports, so build it first if your docs import compiled output (`npm run build`), and install dependencies for Python projects. If something cannot be loaded, docrot warns and skips it instead of guessing.

## Rules

| Rule | Fires when |
|---|---|
| `missing-export` | a snippet imports a name the package does not export (JS/TS `import`/`require`, Python `from x import y`) |
| `missing-member` | a snippet uses `Thing.member` and the real `Thing` has no such member |
| `unresolvable-import` | a subpath or submodule cannot be imported, e.g. blocked by `exports` |
| `unknown-flag` | a `--flag` passed to one of your CLIs is not in its `--help` (subcommands too) |
| `unknown-script` | `npm run x` / `pnpm run x` where no workspace package has script `x` |
| `unknown-make-target` | `make x` where the Makefile has no `x:` target |
| `broken-link` | a relative link points at a file that does not exist |
| `broken-anchor` | a `#heading` link has no matching heading, in this file or the linked one |
| `output-mismatch` | a snippet followed by an `output` block prints something else |
| `run-failed` | a snippet you marked runnable throws or exits non-zero |
| `stale-version` | an install command or dependency pins an older major version (warning by default) |

## Running examples

Snippets only run when you opt in. A snippet runs when:

- it is followed by an `output` block, whose contents must match what it prints. A line containing only `...` matches any number of lines, and `...` inside a line matches any text.
- it has `<!-- docrot: run -->` above it, in which case it must exit successfully.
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

Snippets run from the repository root and can import your own packages by name. TypeScript snippets run directly on Node 22.6 and later.

## Directives

An HTML comment directly above a code block, or `docrot:<name>` after the language on the fence line:

| Directive | Effect |
|---|---|
| `<!-- docrot: skip -->` | ignore this block |
| `<!-- docrot: run -->` | run this block; it must exit successfully |
| `<!-- docrot: expect-error -->` | run this block; it must fail |
| `<!-- docrot: continue -->` | prepend the previous block(s) of the same language when running |
| `<!-- docrot: output -->` | treat the next block as expected output (or use the `output` language) |
| `<!-- docrot: disable-next-line [rule...] -->` | silence findings on the next line |
| `<!-- docrot: disable [rule...] -->` | silence rules for the whole file |

## Configuration

`.docrot.json`, or a `"docrot"` key in `package.json`. Every field is optional:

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
docrot --no-banner           # skip the startup wordmark
```

Exit codes: `0` clean, `1` errors found, `2` usage error.

Use `--no-exec` in workflows that handle untrusted code, such as `pull_request_target`. It keeps the link, anchor, script, make-target and version checks, but never imports or runs anything from the repository.

## Programmatic API

```js
import { check } from 'docrot';

const result = await check({ cwd: process.cwd(), run: 'none' });
for (const f of result.findings) console.log(`${f.file}:${f.line} ${f.rule} ${f.message}`);
```

## Pricing

docrot is free for public repositories and for local use, with every check included.

**docrot Pro** is for private repositories on CI: **$12/month or $120/year per GitHub organisation or user**, unlimited repositories and seats. Without a key, docrot still runs in private repositories and reports everything, but it does not fail the build.

Pro keys are verified offline. docrot makes no network calls and collects no telemetry. Add the key as a `DOCROT_LICENSE` repository or organisation secret.

<!-- TODO(before launch): replace with the real checkout link -->
Get a Pro key: _checkout link coming soon_.

## FAQ

**Does it run my code?** Only to find out what your packages export (it imports them, the way your users do), to read your CLIs' `--help`, and to run snippets you opt in. `--no-exec` turns all of that off.

**Will it flag pseudo-code?** No. Static checks only fire on concrete facts, and snippets only execute when you ask.

**What about external links?** docrot checks links inside your repository. For external URLs, pair it with a link checker such as lychee.

## License

[Elastic License 2.0](LICENSE). You can use, copy and modify docrot freely, including at work. You may not offer it as a hosted service, or remove or circumvent the Pro license-key check.
