# fw-dev jobs

Lists the jobs that have failed for good, the newest first, 100 at most. `jobs retry` starts one again.

```sh
npx fw-dev jobs [options]
npx fw-dev jobs retry [<id>] [options]
```

Both connect to the database of the app. They run none of its code, and never show what a job was given.

## jobs

| Option                | Default                                  | What it does                                                            |
| --------------------- | ---------------------------------------- | ----------------------------------------------------------------------- |
| `--name <value>`      | all                                      | Only jobs of this name, such as `invoice.sendReceipt`                   |
| `--workspace <value>` | all                                      | Only those of this company, by its name or ID                           |
| `--schedules`         | off                                      | Shows the work at fixed times instead: what is late, failed or left out |
| `--app <value>`       | the nearest app from this folder upwards | The folder of the app                                                   |
| `--json`              | off                                      | Gives the answer as one JSON object                                     |
| `--help`              | off                                      | Shows the help                                                          |

```sh
npx fw-dev jobs
```

```text
2026-12-26T23:18:51.076Z  01a2b4a6-5ba3-74c8-971f-a4c375009181  invoice.sendNew  default  job.given_up
To start one again: "fw-dev jobs retry" and its ID.
```

Each line has the time of the failure, the ID, the name of the job, the company and the [code of the error](../../core/jobs.md#failed-jobs).

```sh
npx fw-dev jobs --schedules
```

```text
invoice.remindLate  default  no run yet  next 2026-12-28T07:00:00.000Z
```

Each line has the name, the company, how the last run ended and when the next one is, in UTC.

## jobs retry

Starts a job again that has failed for good. It gets all its tries again, keeps its ID, and has the rights that hold now. Repair the cause first.

| Argument or option | Default                                  | What it does                                              |
| ------------------ | ---------------------------------------- | --------------------------------------------------------- |
| `<id>`             | needed, or `--name`                      | The ID that `jobs` shows                                  |
| `--name <value>`   | off                                      | Starts all that have failed of this name, in place of one |
| `--app <value>`    | the nearest app from this folder upwards | The folder of the app                                     |
| `--json`           | off                                      | Gives the answer as one JSON object                       |
| `--help`           | off                                      | Shows the help                                            |

```sh
npx fw-dev jobs retry 01a2b4a6-5ba3-74c8-971f-a4c375009181
```

```text
Started 1 job again.
```

## In a script

With `--json`, the answer is one line of JSON: `ok`, `result` and `problems`.

```json
{
  "ok": true,
  "result": {
    "failed": [
      {
        "id": "01a2b4a6-5ba3-74c8-971f-a4c375009181",
        "name": "invoice.sendNew",
        "code": "job.given_up",
        "since": "2026-12-26T23:18:51.076Z",
        "workspace": { "id": "01a2b4a6-1bb6-79fd-b456-ef873f26026a", "name": "default" }
      }
    ],
    "more": false
  },
  "problems": []
}
```

| Command            | `result`                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `jobs`             | `failed`, and `more` if there are over 100                                                                                        |
| `jobs --schedules` | `schedules`: `name`, `run`, `code`, `lastDue`, `began`, `leftOut`, `next`, `lateSince` and `workspace`. `notShown`: how many more |
| `jobs retry`       | `started`: how many                                                                                                               |

| Exit code | Meaning                                                    |
| --------- | ---------------------------------------------------------- |
| 0         | It worked, also if no job has failed                       |
| 1         | It did not work. `problems` says why                       |
| 2         | Something that was typed is wrong, or there is no app here |
| 3         | Something is missing, such as the ID for `jobs retry`      |

## Errors

| `code`                  | When                                                | What to do                                        |
| ----------------------- | --------------------------------------------------- | ------------------------------------------------- |
| `job.not_found`         | No job has this ID, or no fixed work has this name  | Look at the list. A job that succeeded is gone    |
| `job.not_failed`        | The job waits, runs or is due later                 | Nothing. It was left alone                        |
| `job.other_run`         | Another run of the same fixed work waits or goes on | Wait until that one is over                       |
| `workspace.not_found`   | No company has this name or ID                      | Look at the name                                  |
| `migration.not_applied` | The database is behind the files in `migrations/`   | `npx fw-dev migrate expand`                       |
| `database.unavailable`  | The database does not answer                        | See that it runs, and that the settings are right |

## Related

- [Jobs](../../core/jobs.md)
- [`job`](../sdk/job.md)
