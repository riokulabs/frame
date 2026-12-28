# Working in this repository

Rioku Frame is a TypeScript framework in an early stage. The README has the layout and the commands.

## Before you open a pull request

Run `node --run build`, then the tests of what you changed, such as `node --test tests/guide.test.ts`, and once
`node --run fix`. CI runs the whole `node --run check`. It ends with one line: passed, or which steps failed. Each
problem names the place and how to fix it. Only CI can see the text of the pull request.

## Where code goes

ADR 0002 in `docs/decisions/adr/` has the full standard with its reasons. `node --run check` refuses what breaks these
rules, and says how to fix it.

- A package stands in `packages/<group>/<name>/`. The group says which of our packages it may import:
  - `core`: core packages, by the table in `scripts/check/imports/import-table.ts`.
  - `public`, what others install: by the same table. `sdk` only `contracts`.
  - `capabilities`, one package for each capability that plugins can swap: `sdk`.
  - `plugins`: `sdk` and `capabilities`, never the core or another plugin.
  - `apps/<name>/`: `sdk`, `client`, `capabilities` and `plugins`. It lists `cli` too, but no file imports it. Its own
    plugins stand in `apps/<name>/plugins/<plugin>/` and follow the rules for `plugins`.
  - The tests of each may use `testing` too, listed under `devDependencies`. Other code never uses it.
- Only `database` may use a database driver or `node:sqlite`. What else `core` and `public` may use from outside stands in
  the table in `scripts/check/outside-packages/outside-packages.ts`. A new entry is a pull request of its own.
- `tests/` may use every package, by its name and only through its `exports`.
- `comparisons/payload/` follows the rules of `tests/`, with its own tests in `test/`. Payload is never installed by `check`,
  so code that imports it stands in `with-payload/` alone, and nothing outside imports from there. The same holds for
  `comparisons/fastify-and-nestjs/`, with `with-packages/`.
- A folder of a package is a subject, such as `resolve/`, and never a kind, such as `types/` or `utils/`. A subject
  starts as one file and becomes a folder at the third. Two folders below `src/` at most.
- The file with the folder's name is its door: other folders import `resolve/resolve.ts` and nothing else from
  `resolve/`. Imports make no circle.
- `src/index.ts` is the one entry of a package and its only index file. It passes on what others may use, name by
  name, never with `export *`. That of a plugin is the plugin itself: its imports and `export default definePlugin()`.
- Tests stand in `test/`, in the same folders as the code in `src/`, with `fixtures/` for files that a test reads and
  `support/` for code that tests share. A test of several packages goes in `tests/`.
- File names in kebab-case, named exports only, no `any`, no `!`. A function may have a complexity of 15 at most, as the
  linter counts it. More than 300 lines in a file or 60 in a function give a hint: split by meaning, never to fit a number.
- Somebody who has only the code can read it. `check` refuses these, but for what `unfinished.ts` in
  `scripts/check/readable-code/` still lists for a package. That list only gets shorter, and has the number of functions
  that are too complicated.
  - Private words in a name, such as `door`, `told` or `cut`. Use those of the trade: handler, route, middleware, limit,
    principal, transaction, record, location, context, options, result.
  - An exported name that another file exports too. It says what it is without its folder: `RecordLocation`, not `Place`.
  - The number of a rule, one of our RFCs or a story in a comment or the title of a test. Give the reason in words.
  - `...{ a, b }` and `...[a, b]`, which do nothing.
- A new package has `package.json`, `tsconfig.json`, `src/index.ts`, tests with its first code, and outside `core` a
  `README.md`. It holds nothing else but its manifest and, in a plugin, `schema/`. Any other file is refused, so keep
  helper scripts and notes outside the repository.

## Rules

- ES modules only. A package offers what its `exports` field lists, and nothing else.
- Local imports end in `.ts` everywhere. The build writes `.js` into the compiled code.
- Use only TypeScript that Node.js can run by removing the types: no enums, namespaces or parameter properties.
- A test states its expected result in full. It never calculates it with the code under test.
- Tests end in `.test.ts`, and tests of types in `.types.test.ts`. They use `node:test` and `node:assert`. One that needs
  a database ends in `.db-test.ts`: `node --run test:db` runs it on PostgreSQL and on MariaDB, and `check` does not.
- Enough tests, not more: one for each rule, each refusal and each fixed bug, at the lowest level that can show it.
- Tests are fast: `check` takes less than 60 seconds and all unit tests less than 10, without waiting or the network.
- A core package imports only what the table in `scripts/check/imports/import-table.ts` allows, by name, and lists it in its
  `package.json`. A change to the table is a pull request of its own.
- An outside package that a core package imports stands in that package's own `package.json`: under `dependencies` for
  `src`, under `devDependencies` for its tests, and for an `import type` that no published type names.
- No copied code: 8 lines and 70 tokens or more fail. A copy that must stay goes in `scripts/check/duplicates/accepted-copies.json`
  with a reason. Tests and files that end in `.generated.ts` do not count.
- Do not weaken a check to make a change pass. Change a check in a pull request of its own.
- An error says where the problem is and how to fix it.

## Dependencies

- Ask first whether Node.js already has it. Add a package with `npx --yes pnpm@12.29.0 add --workspace-root --save-dev --save-exact <name>`.
- No version younger than 7 days, and no install scripts. Do not add exceptions.
- All packages are private. Never publish one.

## Names

`identity.json` holds the product name, the npm scope and the command. To change one, change it there, run the check,
and correct each place it lists. Then run the install command to update the lock file.

## Commits and pull requests

- Commit subjects and pull request titles look like `feat(schema): merge two field lists`, with 72 characters at most.
  Types: feat, fix, docs, test, build, ci, refactor, revert. The scope may be left out. It is the name of a
  package, or specs, rfcs, decisions, spikes, checks or deps.
- A breaking change has `!` before the colon and a line `BREAKING CHANGE: <what breaks>` in the text. The title and text of
  a pull request become the commit on `main`.
- No AI attribution: no co-author line for a tool, no "Generated with" line, no link to a conversation.
- This repository is public. Nothing private goes in a commit, a pull request or an issue.
