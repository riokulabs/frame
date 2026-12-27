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

---

## check

```text
The app holds together.
Not checked: values from outside the app, database
```

A warning does not change the exit code. Run it before each commit.

## routes

```text
GET /hello/:name in routes/hello.ts, for anyone, reads no records
GET /invoices/unpaid in routes/unpaid.ts, for every member
POST /invoices/:invoice/send in routes/send.ts, for members with the right "invoice.send"
```

It lists the routes of your app and those that plugins bring. A route that changes something is an action, and needs the right of its name. With `--json`, each has its name, its file and who may call it. If the app has a mistake, it says the same as `check`.

## migrate plan

```text
Planned in migrations/next.json:
  add invoice.note (app): instant
```

If something would be lost, it stops with `migration.confirm_loss` and exit code 3, and prints what the file for `--answers` has to hold. In a terminal, it asks you.

## migrate expand

Run it before you start the new version of your app. It goes through all migrations that this database has not had. If it is stopped, start it again.

## migrate contract

It asks for the name of the database, so that nobody finishes the wrong one. Without a person, give it with `--target`.

## member add

```sh
npx fw-dev member add --address=ana@example.com --roles=accountant
```

The role `core.owner` is built in. It gives and takes the roles of others, and opens no record.

## jobs

```sh
npx fw-dev jobs
```

```text
2026-12-26T23:18:51.076Z  01a2b4a6-5ba3-74c8-971f-a4c375009181  invoice.sendNew  default  job.given_up  The invoice has no address that a mail can go to.
To start one again: "fw-dev jobs retry" and its ID.
```

Each line has the time of the failure, the ID, the name of the job, the company and the [code of the error](../../core/jobs.md#failed-jobs). Behind `job.given_up` stands the text that your code gave to `giveUp`.

```sh
npx fw-dev jobs --schedules
```

```text
invoice.remindLate  default  no run yet  next 2026-12-28T07:00:00.000Z
```

Each line has the name, the company, how the last run ended and when the next one is, in UTC.

With `--json`, `result` has `failed`, and `more` if there are over 100. With `--schedules`, it has `schedules`, and in `notShown` how many more there are.

## jobs retry

```sh
npx fw-dev jobs retry 01a2b4a6-5ba3-74c8-971f-a4c375009181
```

```text
Started 1 job again.
```

| `code`                | When                                                | What to do                                     |
| --------------------- | --------------------------------------------------- | ---------------------------------------------- |
| `job.not_found`       | No job has this ID, or no fixed work has this name  | Look at the list. A job that succeeded is gone |
| `job.not_failed`      | The job waits, runs or is due later                 | Nothing. It was left alone                     |
| `job.other_run`       | Another run of the same fixed work waits or goes on | Wait until that one is over                    |
| `workspace.not_found` | No company has this name or ID                      | Look at the name                               |

## create

The folder has to be empty, or not there yet. [Getting started](../../getting-started.md) goes on from here.

## env create

For somebody who has cloned an app: Git holds neither of the two files.

## key new

Write `tokens` behind it: `npx fw-dev key new tokens`. Without this word, the command does nothing. There is no other key that it could make.

## dev

It shows a link that lets your browser in. The app answers only your own computer.

## start

For a server. Run `migrate expand` first: with a database that is behind, the app does not start. Stop it with Ctrl+C or the signal `SIGTERM`: requests and jobs that run have 30 seconds to end.

## state

Take the exit code for a check from outside: 0 only if all is well.
