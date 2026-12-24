# ADR 0002: Packages stand in groups, the path says what may be imported, and code follows one written standard

Status: accepted, 2026-12-22

Register ID: DEV-14 (new, Recommended)

Replaces: nothing. It adds to FND-06 and FND-18.

## What made us decide

Twelve empty packages lie side by side in `packages/`. The plan has more than thirty: public packages, one for each capability, plugins and sample apps. In a flat list, nobody sees which may use which. How a
package looks inside is not written down either, so each author would decide it alone. Moving empty packages costs one pull request. Later it costs one for every open branch.

## Options

| Option                                               | For                                                                       | Real cost                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Groups of packages (chosen)                          | The path shows the layer, and a check can read it. Medusa has such groups | Paths are longer. Six files of the checks and the build know today's depth and must change once |
| A flat list                                          | Nothing to move. typescript-eslint and Vercel AI do it                    | The layer stands only in a table. With thirty packages, people have to look it up               |
| Several repositories                                 | A hard border                                                             | A change over two layers needs two pull requests and a release between them                     |
| Tests in `test/`, with the folders of `src` (chosen) | Nothing of a test is built or shipped, and no check needs an exception    | A test is one folder further away. After a move of code, its test has to move too               |
| Tests beside the code                                | Easy to find. tRPC, Backstage and Vercel AI do it                         | The build, the copy check and the import rules each need an exception for them                  |
| Folders by kind: `types/`, `utils/`, `errors/`       | Known to many                                                             | One change touches every folder, and `utils/` grows without an owner                            |

Looked at on December 22, 2026: [Backstage](https://github.com/backstage/backstage), [Medusa](https://github.com/medusajs/medusa),
[typescript-eslint](https://github.com/typescript-eslint/typescript-eslint), [tRPC](https://github.com/trpc/trpc), [Vercel AI](https://github.com/vercel/ai).

## Decision

Each rule ends with who finds a break: **check** (our own script), **lint** (Biome), or **review** (a person).

### The repository

```
packages/
  core/          what is always there: contracts, conditions, schema, kernel, database, access, data, actions, jobs, ...
  public/        what others install: sdk, testing, client, cli, upgrade
  capabilities/  one package for each capability that plugins can swap: contract-notify, ...
  plugins/       our own plugins, edges included: auth-better, files-local, edge-rest, edge-mcp, admin, ...
apps/            the sample apps
tests/           tests over several packages
comparisons/     comparisons with other systems, never shipped, each with a lock file of its own
scripts/         the build and the checks
docs/            specs, RFCs and decisions
```

1. A package is `packages/<group>/<name>`. The groups are the four above. A sample app is `apps/<name>` and looks like the project of an app developer (DEV-02). Its own plugins are packages
   too, in `apps/<name>/plugins/<plugin>`, and follow the rules for `plugins`. Of the rules below, 2 to 4, 9, 17, 20 to 31 and 37 hold for the app itself, and its tests are in its `test/`. The name of a package is the package's name without the scope, and no two groups have the same one. (check)
2. What a group may import, by name, as a type or not, and what its `package.json` may list (check):

   | Group          | May import                                                                                                                                      |
   | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
   | `core`         | `core`, as the import table says for each package                                                                                               |
   | `public`       | `core` and `public`, as the same table says for each package. `sdk`: only `contracts`                                                           |
   | `capabilities` | `sdk`                                                                                                                                           |
   | `plugins`      | `sdk` and `capabilities`. Never another plugin, and never `core`                                                                                |
   | `apps`         | `sdk`, `client`, `capabilities` and `plugins`. Its `package.json` also lists `cli`, whose command starts the app; no file of the app imports it |

   This is checked in this repository only, and it is no protection. A plugin from somewhere else finds the core packages in `node_modules` and can import them (FND-05).

3. `testing` is for tests: those of every package may import it, and code that runs in an app may not. It then stands under `devDependencies`. (check)
4. A relative path never leaves its package. (check)

### Inside a package

`kernel`, once RFC 8 to 11 are built:

```
packages/core/kernel/
  package.json
  tsconfig.json
  src/
    index.ts
    connect.ts
    resolve/   resolve.ts  check-manifests.ts  describe-problem.ts
    load/      load.ts  read-config.ts  read-manifests.ts  load-plugins.ts
    settings/  settings.ts  read-environment.ts  secret.ts
    run/       run.ts  start-order.ts  stop.ts
  test/
    connect.test.ts
    resolve/   resolve.test.ts  check-manifests.test.ts
    load/      load.test.ts
    fixtures/
```

`data` will have `reads/`, `writes/`, `layers/`, `history/` and `allocation/` in the same way. `contracts` stays flat until one of its subjects has three files.

5. A folder is a subject. No folder or file of a package is named `types`, `utils`, `util`, `helpers`, `common`, `shared`, `lib`, `misc`, `constants` or `interfaces`. (check)
6. A subject is one file. With its third file it becomes a folder, or from the start if its RFC already names three. (review)
7. Below `src` there are at most two levels of folders. (check)
8. The **door** of a folder is the file with the folder's name: `resolve/resolve.ts`. Each folder has one. Code outside the folder imports only the door. So everything else in the folder is internal. (check)
9. Imports make no circle. An `import type` does not count, because nothing of it is left when the code runs. (lint)
10. `src/index.ts` is the only index file. It holds only `export { ... } from` and `export type { ... } from`, and names each thing. `sdk` does so too: what is
    new in `contracts` reaches plugins only when a line of `sdk` names it, and a reviewer sees that line. The one exception is a
    plugin: its `src/index.ts` is the plugin itself, with `export default definePlugin({ ... })` and the imports that this needs. (check)
11. A package has one entry, `"."`, in `exports`. A second one needs an ADR. (check)
12. A type, an error code or a constant stands in the file of its subject. What several packages need stands in `contracts`, again by subject. (review)
13. Generated code ends in `.generated.ts` and is never edited by hand. (review)

### Tests

14. Tests of one package are in its `test/`. The folders below it are those of `src`, and besides them, at any level, `fixtures/` for files that a test reads and `support/` for code that several tests share. (check)
15. A test for one file has the name of that file. A test over several files stands in the folder of its subject and is named after what it shows. (review)
16. A test may import every file of its own package, past the doors too. From another package it takes only what `exports` offers. (check)
17. The ending says what a test needs (check):

    | Ending           | Is for                                         | Run by                                                                                               |
    | ---------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
    | `.test.ts`       | Everything that needs no server and no waiting | `node --run test`, and so `check`                                                                    |
    | `.types.test.ts` | What must compile, and what must not           | The same                                                                                             |
    | `.db-test.ts`    | What needs a real database                     | `node --run test:db`, on PostgreSQL and MariaDB, in CI as a step of the job `check`, which must pass |

18. `test:db` and its step in CI come with the first `.db-test.ts`. Until then `check` refuses that ending, so that no such test lies there and never runs. (check)
19. A test over several packages is in `tests/`. The promises of a capability are in the package of that capability (S-010). Helpers that several packages need, and the leak test, are in `testing`. (review) A comparison with another system is in `comparisons/<system>/`. It is no package of the workspace, and nothing in `packages/` or `tests/` imports it. Our packages are used there as in `tests/`. What the other system needs stands in the lock file of that folder alone. `check` reads the folder and never runs a comparison. (check)

### Code

Where an accepted RFC writes a type or a signature, the RFC wins, to the letter, also over rules 26, 27 and 29. RFC 8 to 12 stay as they are. RFCs written from now on follow these rules.

20. Files are named in `kebab-case`. Functions and values are `camelCase`, types and classes `PascalCase`. (lint for files, review)
21. Exports have names. A default export is only for the `src/index.ts` of a plugin, a file of an app, or a file that a tool reads. (lint)
22. Functions and plain data. A class is only for an error, or to keep something private. (review)
23. What can go wrong in normal use is a result: `{ ok: true, ... }` or `{ ok: false, problems }`, with all problems at once. `throw` is for a mistake in the calling code and for a fault. (review)
24. An error has a code of the form `area.reason` (CON-16) and says how to fix it. An error that wraps another keeps it as `cause`. An RFC can leave out text of a foreign program there, if it may hold values of records. (review)
25. "Not there" is `undefined`. `null` stands only in data where it is a value, such as JSON or a column. (review)
26. Every promise is waited for or handed on. What can take long takes an `AbortSignal` with the name `signal`. A time is a number of milliseconds, and its name ends in `Ms`. (review)
27. Fields of exported types, and lists that a function receives, are `readonly`, unless changing them is their purpose. (review)
28. No `any`, no `!`, no `enum`. A cast with `as` stands only where data enters, right after the check that proves it. `as const` and `satisfies` are free. (lint, and review for casts)
29. A function with more than three parameters takes an object. (review)
30. A function has a complexity of at most 15, as Biome counts it, tests included. A file of more than 300 lines or a function of more than 60 gives a hint and is accepted: code is split by meaning, and not to fit a number. No comment switches these limits off. (check)
31. A comment says why, not what, in words that hold without any other document. No comment and no title of a test has the number of a rule, of one of our RFCs or of a story. The RFCs of the internet may be named. The README of a package links to its design. (check, and review for the reason)

### Everything else

32. A new package has `package.json`, `tsconfig.json`, `src/index.ts` and, with its first code, `test/`. The check names each part that is missing, so there is no script to create one. (check)
33. Packages outside `core` have a `README.md`, because it goes to npm with them. All else about how things work is in `docs/`. (check)
34. A manifest stands beside `package.json`, and the schema files of a plugin in `schema/`. (check, once their RFCs are built)
35. SQL stands in the file of its subject, never in a file of its own that is loaded while the app runs. Where migrations go is settled by their RFC. (review)
36. The import table also names what each package of `core` and `public` may import from outside. Anything else is refused, and a new entry is a pull request of its own. (check)
37. Only `database` may import a database driver or `node:sqlite`. The table lists the drivers. For all else from outside, `capabilities`, `plugins` and `apps` are free. So no plugin
    of ours gets at the data without the access rules. (check)
38. Each check has a folder in `scripts/check/`, with its test beside it: nothing there is shipped. (review)

### Code that others can read

39. A name uses the words of the trade: handler, route, middleware, limit, principal, transaction, record, location, context, options, result. The words that `check` refuses stand in `scripts/check/readable-code/read-code.ts`. (check)
40. An exported name says what it is without its folder, and is there once in the repository. A type and the value with the same name in one file count as one. (check)
41. No spread of an object or a list that is written out in the same place, such as `...{ a, b }`. (check)
42. `scripts/check/readable-code/unfinished.ts` lists for each package which of the rules 31 and 39 to 41 it does not follow yet, and how many of its functions are over the limit of rule 30. The list only gets shorter: a new package is not on it, one more complicated function is refused, and so is an entry that is no longer needed. (check)

## What this affects

| Decision | Still holds? | Why                                                                                                                                        |
| -------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| FND-06   | Yes          | The groups are its layers. An edge is a plugin that reaches others only through the action catalog, so rule 2 keeps it from importing them |
| FND-17   | Yes          | ES modules, one entry, and `exports` stay as they are                                                                                      |
| FND-18   | Yes          | The packages and their import table do not change. Only their folder does                                                                  |
| DEV-02   | Yes          | The sample apps are such projects, so rule 1 leaves their folders to DEV-02                                                                |
| DEV-04   | Yes          | Database tests use real servers. Rule 17 gives them an ending and a command                                                                |
| DEV-08   | Yes          | Each of these tests still gets a workspace of its own                                                                                      |

The RFCs name packages and not folders, so none of them changes.

**The move has to change with it,** in one pull request: the workspace list, the references in `tsconfig.json`, the build, the checks of imports, copies, test files, names and package age, and the scopes of commit
subjects. `.tsbuildinfo` moves out of `dist`, which is what gets published. A scope stays the name of a package, in whatever group it is. Otherwise every older commit with `(schema)` would fail.

## Changes

- 2026-12-24, rules 30, 31 and 39 to 42: three readers who did not know the code found it hard to read. The limits of 300 and 60 lines had led to files and functions that were cut to fit, and to spreads that only save lines. Rule 31 had asked for the numbers of rules, so nobody could read the code without the RFCs.

## What would change our mind

- More than one import in ten that `check` refuses is moved past the rule with an exception instead of better code.
- A subject needs a third level of folders in two packages. Then either the limit or the cut into packages is wrong.
- Database tests are left out of a change because their command takes longer than 5 minutes.
