<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev jobs

## jobs

List the jobs that have failed for good, the newest first, 100 at most.

```sh
npx fw-dev jobs [options]
```

It shows the ID, the name, the workspace, the code of the error and when that was. Of a job that gave up, it shows the text that stands in its code for that, and never what a job was given. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names.

| Option                | Needed | What it does                                                                |
| --------------------- | ------ | --------------------------------------------------------------------------- |
| `--name <value>`      | no     | Only jobs of this name, such as invoice.sendReceipt                         |
| `--workspace <value>` | no     | Only those of this workspace, by its name or ID                             |
| `--schedules`         | no     | In place of them, the work at fixed times: what is late, failed or left out |
| `--app <value>`       | no     | The folder of the app, in place of the nearest one from here upwards        |
| `--help`              | no     | Show this text                                                              |
| `--json`              | no     | Give the answer as one JSON object                                          |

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

Start a job again that has failed for good, or all of one name.

```sh
npx fw-dev jobs retry [<id>] [options]
```

Repair its cause first. It has all its tries again, runs for whom it ran before, with the rights of now, and keeps its ID, so another server that was asked with this ID still notices a repeat. A job that has not failed is left alone. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names.

| Option           | Needed | What it does                                                         |
| ---------------- | ------ | -------------------------------------------------------------------- |
| `--name <value>` | no     | All that have failed of this name, in place of one ID                |
| `--app <value>`  | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`         | no     | Show this text                                                       |
| `--json`         | no     | Give the answer as one JSON object                                   |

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

## Related

- [All commands](./all.md), exit codes and `--json`
