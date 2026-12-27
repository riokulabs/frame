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
| `text`, `shown`, `leftOut`                 | Of [your own lines](#your-own-lines)                                                                  |

**No line of the framework holds what somebody typed,** no value of a record, no address of a sender and no secret. That is so for the text of an error in your code too: it can hold the name of a customer. Your own lines do so only with `shown`.

## Which lines matter

| `event`                              | What it means                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `system.unexpected`, `action.failed` | Your code threw an error. Repair it. With a `code` in `error` that begins with `database.`, look at the database instead |
| `job.failed`                         | A [job](../core/jobs.md#failed-jobs) has failed for good, and waits for you                                              |
| `system.busy`                        | More came than the app or its database could take                                                                        |
| `app.not_awaited`                    | An `await` is missing, at the place in `error.at`                                                                        |
| `server.unknown_proxy`               | A [proxy](./proxy.md) is not named                                                                                       |
| `log.missing`                        | Whoever reads the log is too slow, so lines were lost                                                                    |

An alarm for `"level":"error"` is a good beginning. Lines with `info`, such as `auth.required`, come every day.

## Slow requests

A request that takes a second or longer has a line that says where the time went, in milliseconds:

```json
{
  "level": "warn",
  "event": "request.slow",
  "request": "0af7651916cd43dd8448eb211c80319c",
  "values": {
    "ms": 1840,
    "route": "POST /invoices/:invoice/send",
    "waited": 12,
    "database": 95,
    "questions": 7,
    "measured": 1702,
    "longest": "mail company",
    "rest": 31,
    "busy": 24
  }
}
```

| Value       | What it is                                                                              | If it is large                                                                |
| ----------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `waited`    | Waiting for a connection to the database                                                | Too much runs at once, or something keeps its connection for long             |
| `database`  | The database at work                                                                    | Look for an index that is missing, or for many `questions`, such as in a loop |
| `questions` | How often the code asked `data`                                                         | Ask for several records at once                                               |
| `measured`  | What your code [measures itself](#measure-a-part-yourself)                              | See `longest`: the name of the part that took most of it                      |
| `rest`      | Everything else, such as another server that your code asked                            | If `busy` is small, the code waited for something                             |
| `busy`      | For so long the process was computing in this time, for this request or for another one | Move a long calculation into a [job](../core/jobs.md)                         |

`waited`, `database`, `measured` and `rest` are the whole time together. It ends when the answer begins, so somebody who reads or sends slowly makes no request slow.

The setting [`slowMs`](../reference/settings.md) says from when on a request is slow. In a rush, there are ten such lines in a second, and `request.slow_more` with the number of the others.

### Measure a part yourself

If much of the time is in `rest`, give the part that you suspect a name. `measure` stands beside `log`:

```ts title="services/mailing.ts"
import { service } from "@unpublished/sdk";

export const mailing = service("mailing", ({ measure }) => ({
  send(letter: string) {
    return measure("mail company", () => fetch("https://mail.example.com/letters", { method: "POST", body: letter }));
  },
}));
```

It gives what the function gives, and passes on an error as it is. For a promise, you get a promise of the same value. Some HTTP clients add methods to theirs, so put the whole call into the function: `measure("bank", () => client.get(url).json())`.

Write the name out in the code: one that is put together becomes `other`, so nothing that a customer typed gets into the log. It has 60 characters at most. If one `measure` runs inside another, the time counts for the inner one.

A job has no such line, so there `measure` only runs the function.

## Send it elsewhere

The app writes to its standard output, and leaves the rest to what runs it. Docker, systemd and Kubernetes collect that already, and Loki, Datadog and others read JSON as it is.

```sh
npx fw-dev start | tee --append app.log
```

If the other program ends, the app goes on without a log.

## Your own lines

`log` stands beside `data`, in each route, action, job, service, hook, rule and singleton:

```ts
export const pay = route("POST /invoices/:id/pay", {
  handle: async ({ params, log }) => {
    log.info("payment begins", { invoice: params.id, status: "sent" });
  },
});
```

In the line, `event` is `app.log`. It has the text, the values, and the number of the request, the company and the caller by itself. `log.warn` and `log.error` do the same with their level.

**Write the text out, and put what changes into the values.** `` `payment for ${name}` `` does not compile, and if you get around that, the line has the place in your code instead of the text. A value is one of these:

| Value                             | Example                                    |
| --------------------------------- | ------------------------------------------ |
| A number of at most 13 digits     | `count: 3`                                 |
| `true`, `false` or `null`         | `isFirst: true`                            |
| An ID                             | `invoice: params.id`                       |
| A word of your app                | A state, an option, a role, an action      |
| What was thrown, under `error`    | `error`. Its code and its places are there |
| Any other text, inside `shown(…)` | `to: shown(address)`                       |

Everything else is left out, and `leftOut` in the line says how many values that were. So the address of a customer does not get there by mistake. That holds for a field with `"personal": true` as well, also if it is a number.

**`shown` puts any text in,** up to 200 characters, and `shown` in the line names the value. Whoever reads the log can then read it. Never write `shown(error.message)`: a database writes the value of a customer into it. A secret of the app is left out also there.

A line is written at once, also if the change is not saved in the end. What `console.log` prints goes to the same output, without a number, and hides nothing.

**In development, the window of `dev` shows what is left out,** each value with "not in production" behind it. So you see at once when a value needs `shown`, or a text has to be written out. A secret is not shown there either.

In a [test](../working/tests.md), `app.logged` has all lines that your code wrote, as production has them:

```ts
assert.deepEqual(app.logged, [{ level: "info", text: "payment begins", values: { invoice: id, status: "sent" } }]);
```

## Coming from NestJS

| NestJS                                         | Here                                                  |
| ---------------------------------------------- | ----------------------------------------------------- |
| `nestjs-pino`, an interceptor for each request | Nothing. What fails has a line                        |
| A request ID of your own                       | `request`, also in the answer and in the jobs         |
| A list of fields to hide                       | Nothing. No field gets into the log                   |
| `new Logger(PaymentService.name)`              | `log`, beside `data`                                  |
| `Logger.error(error.stack)`                    | Nothing. What nobody catches is logged with its place |

## Related

- [Routes](../core/routes.md#errors): the codes · [Jobs](../core/jobs.md#failed-jobs): what failed · [Is it running?](./health.md)
- Reference: [Log events](../reference/log-events.md)
