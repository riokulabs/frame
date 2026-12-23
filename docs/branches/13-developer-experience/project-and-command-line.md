# Project, command line and local development

A new project is one package, started with one command. Every command also works without a terminal prompt and can print JSON, so people, CI and agents use the same tools (DEV-02, DEV-03). `fw` is a placeholder for the command name. [S-032](../../specs/S-032-one-command-line.md) decides how every command behaves.

## Project layout

```
app.config.json      plugins, choices, settings
plugins.lock.json    resolved plugins and capabilities
schema/              JSON, one file per collection
access/              roles, restrictions, attributes
collections/         hooks, computed fields
actions/             custom actions
plugins/             local plugins, each with its own manifest
migrations/          reviewed and committed
seeds/  tests/
.generated/          types and metadata, not committed
AGENTS.md            short guide for this version
```

One package is the default because most applications have one deployable part. Folders in `plugins/` are workspaces of the package manager, so a local plugin can later be published without moving code. A separate portal or site justifies a monorepo, and `fw create --workspace` makes one. The layout inside the application stays the same.

`.generated/` is not committed. It comes only from committed files, and it would cause merge conflicts. `prepare` creates it after installation, and `fw check` fails if it cannot be rebuilt.

## First run

1. `npm create <name>` asks three things: name, engine and a starter. Starters are empty, inventory, rental desk or ticketing, the same three applications we test with (UCS-01). Each question has a flag.
2. It installs packages and writes a local `.env` with generated secrets.
3. `fw dev` starts the database, applies schema, loads the seed and prints the admin address with a one-time sign-in link.

The target is 3 minutes on a normal connection with the database image already present, and 5 without it. A CI job measures this on a clean machine for each release.

## Local databases

`fw dev` uses the published Compose file to start the real server at the lowest supported version: PostgreSQL 16 or MariaDB 11.8 (DEV-04). `--engine` selects one. Without a container runtime, it asks for a database address and explains how to get one.

An embedded or in-memory substitute is rejected. It would be a third engine with its own behavior, and there is no equal one for MariaDB.

One engine runs during development. `fw test --engine both` and CI cover the other. The console prints a warning for a query that works only on the current engine.

## Reload

| Change                       | What happens                                  | Target |
| ---------------------------- | --------------------------------------------- | ------ |
| Schema file                  | Compile, compare, apply, write types, restart | 2 s    |
| Action, hook, role           | Restart the process                           | 1 s    |
| Plugin interface code        | Rebuild that plugin and refresh its slot      | 0.5 s  |
| Configuration or plugin list | Resolve again, then restart                   | 3 s    |

The server restarts instead of swapping modules in place. Swapping leaves old timers, caches and registrations behind, and those faults waste more time than a restart. Sessions live in the database, so the browser stays signed in.

If a new schema does not compile, the last working process keeps serving. The error appears in the terminal, the admin and the JSON log.

## One pending migration

Saving a field ten times must not create ten migrations. Development therefore keeps one pending file (DEV-06):

- Each save compares the current schema with the last finished migration and rewrites the pending file.
- The development database moves directly from its present state to the new one.
- Finishing the migration ([S-023](../../specs/S-023-plan-a-migration.md)) names the file with UTC time and a slug, records the hash of the starting schema, and closes it. `fw check` refuses an unfinished one before a branch goes in.
- Because fields have stable IDs, two renames become one.

The database stores the hash of its schema. After a Git branch change, `fw dev` moves it to the new schema. If that would lose data, it offers a separate database for the branch instead.

## Commands

| Command                    | Does                                                                             |
| -------------------------- | -------------------------------------------------------------------------------- |
| `create`, `dev`, `build`   | Start, run and package a project                                                 |
| check                      | Everything that can be verified without running the application                  |
| resolve                    | Choose plugins and write the lock file                                           |
| schema                     | Add, rename, compare and explain collections and fields                          |
| migrate                    | Plan, finish, expand, contract and show status                                   |
| action run                 | Run any action as a named principal                                              |
| inspect                    | List actions with their routes, roles and contract hash, and the effective slots |
| explain                    | Show how an access decision or query was made                                    |
| `seed`, `test`             | Load data and run tests                                                          |
| plugin                     | Search, create, check, pack, audit its manifest, disable, purge                  |
| docs                       | Search the installed documentation                                               |
| `doctor`, `support-bundle` | Examine an installation, or collect a redacted archive                           |
| `upgrade`, `import`        | Move from older versions and other systems                                       |

Plugins can add commands under their own key, such as `fw drafts prune`.

Rules for every command:

- `--json` prints one result object with `ok`, `data` and `problems`. Progress goes to the error stream.
- Exit codes are 0 for success, 1 for problems found, 2 for wrong usage and 3 when confirmation is needed.
- Without a terminal, a command never waits for input. It returns 3 and names the flag to pass.
- Destructive commands support `--dry-run` and name their target database. The person has to type that name ([S-032.4](../../specs/S-032-one-command-line.md)).
- Against production, data commands go through actions, so rules and audit apply (BEH-01).

`check` is the most important command. It validates schema, resolves plugins, compiles types, checks error codes and replays migrations when a database is available. In a pull request it also reports changes to the public surface and to who can do what, using the real access evaluator (AUT-14). An agent can edit, run `check`, read the fixes and repeat.

## Depends on

- DAT-03: schema files are the source.
- DAT-01: both engines are used locally.
- FND-08, FND-14: `resolve` writes the lock file, and all plugins share one migration history.
- DEV-01: each task has one command.
- OPS-01: finished migrations go to the deploy step.

## Affects

- DAT-02: the migration runner needs unfinished and finished states.
- AIN-01: agents use the same commands and results.
- EXP-02: the local schema writer uses the pending migration.
- EVO-06: `upgrade` reads upgrade entries and follows the same output rules.
