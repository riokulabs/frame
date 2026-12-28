# When something goes wrong

Begin with what you see:

- [The app does not start](#it-does-not-start)
- [It says no](#it-says-no)
- [A record is not there](#a-record-is-not-there)
- [It says that something went wrong](#something-went-wrong)
- [It is slow](#it-is-slow)
- [A job does not run](#a-job-does-not-run)
- [I changed something, and nothing happens](#nothing-has-changed)

Three things help with all of them:

| Ask                                                | It tells you                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| `npx fw-dev check`                                 | Everything that is wrong in the files, with the place and what to do |
| `npx fw-dev state`, on the server                  | Whether the running app is well: its database, its jobs and its log  |
| The [log](./logs.md), with the number of a request | What happened to this request                                        |

Every error has a `code`, such as `access.denied`. Search these pages for it.

## It does not start

The message says what is wrong, where, and what to do. A line that begins with `waiting` is no error: the app goes on by itself once the reason is gone.

| You see                         | Most often                                                     | What to do                                                                            |
| ------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `waiting migration.not_applied` | The database is behind the files                               | `npx fw-dev migrate expand`                                                           |
| `waiting database.unavailable`  | The database does not run, or its address or password is wrong | Start it. Look at the [settings](./settings.md) that begin with `APP__CORE__DATABASE` |
| `migration.missing`             | A file in `schema/` has changed                                | [Plan, finish and expand](../data/migrations.md)                                      |
| `migration.release_too_old`     | The database was made for a newer version of the app           | Start that version                                                                    |
| `migration.unknown_version`     | Only a part of a backup was brought back                       | Bring back the whole one. In development, make an empty database and expand it        |
| `migration.parts_missing`       | A backup was brought back, and the command was cut off         | Bring back the whole one. See below                                                   |
| `app.lock_missing`              | `plugins.lock.json` is not there                               | `npx fw-dev resolve`, and commit the file                                             |
| `app.lock_mismatch`             | A plugin is not in the version that was agreed to              | Install that version, or `npx fw-dev resolve`                                         |
| `settings.missing`              | A variable is there on your computer, and not on the server    | Set the one that the message names                                                    |
| `security.unsafe_start`         | In production, a key or the address is missing                 | Do what the message says                                                              |
| `server.cannot_listen`          | Another program has the port                                   | Stop that program, or change `APP__CORE__PORT`                                        |

**A backup counts as brought back only if its command ended without an error.** The app sees at its start when tables are missing, or keys that hold records together. It does not see missing records.

**It works here, and not on the server?** Run `npx fw-dev check` there. Mostly a variable, `plugins.lock.json` or a finished migration did not come along.

## It says no

The app understood the request and refused it. Your code was right, or never ran:

| Status | It means                                | Where to look                                                                                                |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 400    | The request cannot be read              | The body is no JSON, or a header is wrong                                                                    |
| 401    | Nobody is signed in                     | [Signing in](../people/signing-in.md), or the token has ended                                                |
| 403    | They lack the right                     | [Roles](../people/roles.md). `npx fw-dev routes` says who may call each route                                |
| 404    | No such address, or no such record      | `npx fw-dev routes`, and [the next part](#a-record-is-not-there)                                             |
| 405    | The address is right, the method is not | `npx fw-dev routes`                                                                                          |
| 409    | Not possible now                        | `title` has the reason. A `unique` value is taken, or your code said [`refuse`](../working/errors.md#say-no) |
| 412    | Somebody else was faster                | [Two people at once](../data/saving.md#two-people-at-once)                                                   |
| 422    | A value is wrong                        | `faults` names each field and what was expected                                                              |
| 428    | The version is missing                  | The same: [two people at once](../data/saving.md#two-people-at-once)                                         |
| 429    | Too often                               | [How often](../routes/limits.md)                                                                             |

**`auth.cross_site`** is a 403 of its own: the request came from a page at another address, or without the header `Origin`. On a server, look whether `APP__CORE__PUBLIC_URL` is the address that people see. Is the page at another address on purpose? Then [name it](../people/signing-in.md#a-page-at-another-address).

**`ready` in place of an answer,** while you develop: open the link that `dev` shows, in the same browser.

## A record is not there

The app answers the same for a record that is hidden and for one that does not exist, so that nobody learns what there is. A list leaves hidden records out without a word. Go through this in order:

1. **Is it in this company?** Nobody sees the records of another one.
2. **Was it deleted?** Then only its [history](../data/history.md) knows it, and it can be [restored](../data/deleting.md) for 30 days.
3. **Does a role allow it?** Look at `where` in the [grants](../people/roles.md#only-some-records) of this person.
4. **Does a [restriction](../people/restrictions.md) hide it?** It holds whatever the roles say.
5. **Who is asking?** A job and a route with `runsAs` have the rights of that role, and not of the person.

A test shows it in a few lines: a member with these roles, the record, and `get`. See [Try it](../people/roles.md#try-it).

A single field that is missing in the answer: the [`fields`](../people/roles.md#only-some-fields) of the grant do not have it.

## Something went wrong

A 500 is a mistake in the code, and never one of the person. While you develop, the window of `dev` shows the file, the line and the text. On a server, search the log for the number in `request`: [An error in your code](../working/errors.md#an-error-in-your-code).

| `code`              | Most often                                                                          |
| ------------------- | ----------------------------------------------------------------------------------- |
| `system.unexpected` | Your code threw an error                                                            |
| `action.failed`     | The same, in code that changes something. Nothing was saved                         |
| `input.invalid`     | With 500: a question to `data` in your own code is wrong. The window has the place  |
| `app.not_awaited`   | In the log: an `await` is missing. The answer was sent, and the error came after it |

**A 503 is no mistake in the code.** The app or its database has too much to do, or does not run: `system.busy` can be tried again. Is it a 502? Then the [proxy](./proxy.md#errors) does not reach the app.

## It is slow

| You see                                | Most often                                                | What to do                                                                         |
| -------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 422 `data.query_too_slow`              | A question looks into every record: over 5 seconds        | A condition that leaves fewer, or an index on its field                            |
| 503 `action.too_slow`                  | A change took over 5 seconds                              | Call other programs before it or in a [job](../core/jobs.md). Change fewer records |
| 503 `system.busy`                      | More came than the app or its database could take         | Look for the slow question first. Then more servers                                |
| One route is slow with much data       | A question inside a loop                                  | One question with [`include`](../data/relations.md) or `oneOf`                     |
| It adds up or counts by reading all    | Too many records are loaded                               | [`sum` and `count`](../data/reading.md#adding-up)                                  |
| `request.runs_on` in the log           | Code goes on after the answer                             | Move it to a job                                                                   |
| `database.many_connections` in the log | All servers together want more connections than there are | Lower `databaseConnections`, or let the database allow more                        |

In a loop, ten records are fast and a thousand are not. So try it with as many records as you expect in a year.

## A job does not run

First, ask whether it has failed:

```sh
npx fw-dev jobs
npx fw-dev jobs --schedules
```

| You see                                          | Most often                                                            | What to do                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------- |
| It is in the list                                | It has failed for good                                                | Its `code` is explained in [Jobs](../core/jobs.md#failed-jobs) |
| `job.failed_try` in the log                      | It has failed, and is tried again, each time after a longer pause     | Repair the cause. It goes on by itself                         |
| Nothing at all                                   | `later` was never called, or the change was not saved: then no job is | Look at the answer of the request that should have started it  |
| It waits, and `state` says that a job is late    | All places are taken by long jobs, or no server takes jobs            | `APP__CORE__JOB_PLACES`. 0 means none                          |
| `job.unknown` in the log                         | The job was renamed, or this version does not have it                 | Bring the name back until the old jobs are done                |
| It runs, and finds nothing                       | Its role may not see the record                                       | `runsAs`, and the grants of that role                          |
| It ran twice                                     | Its server was stopped in the middle, so another one began again      | [Make it safe to repeat](../core/jobs.md)                      |
| Work at a fixed time comes an hour early or late | It counts in UTC                                                      | Give it a [`zone`](../core/fixed-times.md)                     |
| In a test, nothing happens                       | A test decides when jobs run                                          | `await app.settle()`                                           |

## Nothing has changed

| You changed                                                 | What it needs                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Code                                                        | In `dev`, nothing. On a server, a new start                                      |
| A file in `schema/`                                         | [`migrate plan`, `finish` and `expand`](../data/migrations.md)                   |
| A plugin, or `plugins` and `providers` in `app.config.json` | `npx fw-dev resolve`                                                             |
| `.env`                                                      | A variable of the same name wins over it. So look at the variables of the server |
| A role                                                      | Nothing, for people who have it. Who has it? [Members](../people/members.md)     |

## Still not clear

Make it small: a test with one member and one record that shows it. Most often, writing it shows the reason.

If you ask others, give them the `code`, the output of `npx fw-dev check` and the line of the log. The lines of the framework hold no customer data and no secret. Lines that your own code writes with `shown` or `console.log` can, so look at them first, and at the text in the window of `dev` too.

## Related

- [Errors](../working/errors.md) · [Log events](../reference/log-events.md) · [What is not there yet](../not-there-yet.md)
