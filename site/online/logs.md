# Logs

In production, the app writes one line of JSON for each thing that goes wrong, to its standard output. Every request that fails has such a line, with the number that the caller got:

```json
{
  "time": "2026-12-27T10:17:58.576Z",
  "level": "error",
  "event": "system.unexpected",
  "release": "0.1.0",
  "request": "1ac6ada0dab7a30cc48f75303550b977",
  "route": "GET /report",
  "error": { "at": ["routes/report.ts:3:20"] }
}
```

You set up nothing for that. A request that succeeds has no line. In development, the window of `dev` shows each request in words.

## Find what happened to somebody

A customer calls: "It says that something went wrong." Ask for the number in `request`, or have your page show it. Then look for it:

```sh
grep 1ac6ada0dab7a30cc48f75303550b977 app.log
```

`error.at` names the file and the line in your code. A job that the request started has its number too.

## What stands in a line

| Part                                       | What it is                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `time`                                     | In UTC                                                                                                |
| `level`                                    | `error`: look at it. `warn`: it can become a problem. `info`: the rest, such as a mistake of a caller |
| `event`                                    | What happened. For a request that failed, the [code](../core/routes.md#errors) of its error           |
| `release`                                  | The version of your app, from its `package.json`                                                      |
| `process`                                  | Which one of [several processes](./processes.md) wrote it                                             |
| `request`, `run`                           | The number of the request, and that of the job                                                        |
| `workspace`, `caller`                      | The ID of the company, and of who asked: `member:01a2…`                                               |
| `route`, `action`, `job`, `hook`, `plugin` | Whose code it was                                                                                     |
| `error`                                    | The code of the error, and in `at` the places in your code                                            |
| `values`                                   | A few numbers and words that belong to the event                                                      |

**No line holds what somebody typed,** no value of a record, no address of a sender and no secret. That is so for the text of an error in your code too: it can hold the name of a customer. So you can hand the log on without looking through it first.

## Which lines matter

| `event`                              | What it means                                                               |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `system.unexpected`, `action.failed` | Your code threw an error. Repair it                                         |
| `job.failed`                         | A [job](../core/jobs.md#failed-jobs) has failed for good, and waits for you |
| `system.busy`                        | More came than the app or its database could take                           |
| `app.not_awaited`                    | An `await` is missing, at the place in `error.at`                           |
| `server.unknown_proxy`               | A [proxy](./proxy.md) is not named                                          |
| `log.missing`                        | Whoever reads the log is too slow, so lines were lost                       |

An alarm for `"level":"error"` is a good beginning. Lines with `info`, such as `auth.required`, come every day.

## Send it elsewhere

The app writes to its standard output, and leaves the rest to what runs it. Docker, systemd and Kubernetes collect that already, and Loki, Datadog and others read JSON as it is.

```sh
npx fw-dev start | tee --append app.log
```

If the other program ends, the app goes on without a log.

## Your own lines

The log has only what the framework writes. `console.log` in your code goes to the same output, as you print it. Then it is up to you that no name of a customer stands there. A log for your own code is [not there yet](../not-there-yet.md#everything-around-it).

## Coming from NestJS

| NestJS                                         | Here                                                  |
| ---------------------------------------------- | ----------------------------------------------------- |
| `nestjs-pino`, an interceptor for each request | Nothing. What fails has a line                        |
| A request ID of your own                       | `request`, also in the answer and in the jobs         |
| A list of fields to hide                       | Nothing. No field gets into the log                   |
| `Logger.error(error.stack)`                    | Nothing. What nobody catches is logged with its place |

## Related

- [Routes](../core/routes.md#errors): the codes · [Jobs](../core/jobs.md#failed-jobs): what failed · [Is it running?](./health.md)
