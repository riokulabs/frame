<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# Commands

Everything that you do with an app from the terminal. Run them in the folder of the app, or in any folder below it.

`npx fw-dev --help` lists them, and `npx fw-dev <command> --help` says more about one.

## What all of them do

**With `--json`,** the answer is one line of JSON on the standard output, so that a script can read it:

```json
{ "ok": true, "result": {}, "problems": [] }
```

Each entry of `problems` has `code`, `where`, `message` and `fix`. `dev` and `start` go on until you stop them, so they have no `--json`.

| Exit code | Means                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------ |
| 0         | It worked                                                                                              |
| 1         | It did not work. `problems` says why. Also for a name or an address that the app does not take         |
| 2         | There is no such command or option, an option has a value that it cannot have, or there is no app here |
| 3         | Something is missing: an option, or a yes that only you can give                                       |

**A command that asks for a yes** does so only in a terminal. In a script, give the answer with the option that its page names.

| `code`                | When                                                        |
| --------------------- | ----------------------------------------------------------- |
| `cli.unknown_command` | There is no such command. The message names the closest one |
| `cli.unknown_option`  | The command does not have this option                       |
| `cli.invalid_value`   | An option has a value that it cannot have                   |
| `cli.missing_value`   | An option that is needed is missing                         |
| `cli.no_app`          | Neither this folder nor one above it is an app              |
| `cli.busy`            | Another run is changing the database                        |

## All commands

| Command                                     | What it does                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [`fw-dev resolve`](./resolve.md)            | Choose the plugins of the app, and write its lock file                                            |
| [`fw-dev check`](./check.md)                | Say whether the app holds together, without starting it                                           |
| [`fw-dev routes`](./routes.md)              | Show the routes of the app, or the rules around one of them                                       |
| [`fw-dev types`](./types.md)                | Write the names of the collections for TypeScript, to .types                                      |
| [`fw-dev migrate plan`](./migrate.md)       | Show what changes since the last migration, and write it to migrations/next.json                  |
| [`fw-dev migrate finish`](./migrate.md)     | Close the planned migration, so that it can be brought to a database                              |
| [`fw-dev migrate expand`](./migrate.md)     | Bring the finished migrations to the database, and give the account of the app its rights         |
| [`fw-dev migrate contract`](./migrate.md)   | Finish the migrations in the database, once no older release of the app runs any more             |
| [`fw-dev key new`](./key.md)                | Make a new key for the seals of tokens, while the app runs                                        |
| [`fw-dev member add`](./member.md)          | Add a member with roles to a workspace, and print the ID that --as takes                          |
| [`fw-dev workspace create`](./workspace.md) | Make a workspace, in an app that serves many                                                      |
| [`fw-dev jobs`](./jobs.md)                  | List the jobs that have failed for good, the newest first, 100 at most                            |
| [`fw-dev jobs retry`](./jobs.md)            | Start a job again that has failed for good, or all of one name                                    |
| [`fw-dev create`](./create.md)              | Make a new app in an empty folder, and print the commands that come next                          |
| [`fw-dev env create`](./env.md)             | Write .env and .env.tests.json, for an app that somebody cloned                                   |
| [`fw-dev dev`](./dev.md)                    | Run the app while you work on it, and start it again after each saved file                        |
| [`fw-dev start`](./start.md)                | Start the app, and run it until it is stopped                                                     |
| [`fw-dev state`](./state.md)                | Say whether all is well with the app that runs in this folder: its database, its jobs and its log |
