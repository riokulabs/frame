# Jobs

A job is work that runs after the answer: sending a mail, calling another server, making a file. It is saved in your database together with the change that caused it, and tried again after an error.

```ts title="jobs/send-receipt.ts"
import { id, job } from "@unpublished/sdk";
import { mail } from "../services/mail.ts";

export const sendReceipt = job("invoice.sendReceipt", {
  input: { invoice: id("invoice", { required: true }) },
  async run({ input, data, use, job }) {
    const { customer, email } = await data.invoice.get(input.invoice);
    await use(mail).send({ key: job.id, to: email, text: `Thank you for paying, ${customer}!` });
  },
});
```

Export it from a file in `jobs/`. There is no Redis, no queue to register and no second process: every running app works on jobs.

On this page: [start a job](#start-a-job) · [after an event](#after-an-event) · [at fixed times](#at-fixed-times) · [errors and retries](#errors-and-retries) · [jobs that change data](#jobs-that-change-data) · [rights](#whose-rights-it-has) · [testing](#testing) · [failed jobs](#failed-jobs) · [all options](#options) · [what `run` gets](#what-run-gets) · [limits](#limits) · [coming from BullMQ](#coming-from-bullmq)

The examples use the invoices of [Getting started](../getting-started.md), and this service, which sends mail through another company:

```ts title="services/mail.ts"
import { service } from "@unpublished/sdk";

interface Mail {
  readonly key: string;
  readonly to: string;
  readonly text: string;
}

export const mail = service("mail", () => ({
  async send({ key, to, text }: Mail) {
    const answer = await fetch("https://mail.example.com/send", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ to, text }),
    });
    if (!answer.ok) {
      throw new Error(`The mail was not taken: ${answer.status}`);
    }
  },
}));
```

## Start a job

A route that changes something gets `later`:

```ts title="routes/pay.ts"
import { id, route } from "@unpublished/sdk";
import { sendReceipt } from "../jobs/send-receipt.ts";

export const pay = route("POST /invoices/:invoice/pay", {
  params: { invoice: id("invoice") },
  action: "invoice.receive",
  writes: ["invoice"],
  async handle({ params: { invoice }, data, later }) {
    await data.invoice.update(invoice, { status: "paid" });
    later(sendReceipt, { invoice });
  },
});
```

- **The invoice is paid and the job is there, or neither.** A crash in between loses nothing.
- **`later` returns at once,** and needs no `await`. The job begins right after the change is saved.
- **The input is checked** against `input`, and your editor knows its types.

To wait first, say how long, up to 366 days:

```ts
later(sendReminder, { invoice }, { after: "7 days" });
```

A time is a number and `second`, `minute`, `hour` or `day`: `"90 seconds"`, `"1 hour"`.

A route that only starts a job changes nothing itself, so it says `writes: []`.

## After an event

Creating, updating, deleting and restoring a record are events: `invoice.created`, `invoice.updated`, `invoice.deleted` and `invoice.restored`. `on` says which job follows, wherever the change came from: a route, REST or another job.

```ts title="jobs/send-new.ts"
import { id, job, on } from "@unpublished/sdk";
import { mail } from "../services/mail.ts";

export const sendNew = job("invoice.sendNew", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "mailer",
  tryFor: "2 days",
  async run({ input, data, use, job }) {
    const { email } = await data.invoice.get(input.invoice);
    if (!email.includes("@")) {
      job.giveUp("The invoice has no address that a mail can go to.");
    }
    await use(mail).send({ key: job.id, to: email, text: "You have a new invoice." });
  },
});

export const afterCreate = on("invoice.created", ({ event, later }) => {
  later(sendNew, { invoice: event.record });
});
```

`event` has `name`, `record`, `version`, `at` and `changed`, the names of the fields that changed. The function runs while the change is saved, so it only starts jobs. [Events](./events.md) has the rest: those of your own, and what to know before you rely on them.

## At fixed times

`every` is a job that starts by itself. It runs once for each time and each company, however many servers there are. **After a pause without a server, it runs once for all the times that it missed.** [Work at fixed times](./fixed-times.md) shows how such a run finds the days between.

```ts title="jobs/remind.ts"
import { every, id, job, lt, today } from "@unpublished/sdk";
import { mail } from "../services/mail.ts";

export const sendReminder = job("invoice.sendReminder", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "mailer",
  async run({ input, data, use, job }) {
    const { status, email } = await data.invoice.get(input.invoice);
    if (status === "open") {
      await use(mail).send({ key: job.id, to: email, text: "Please pay your invoice." });
    }
  },
});

export const remindLate = every("monday at 08:00", "invoice.remindLate", {
  zone: "Europe/Berlin",
  runsAs: "mailer",
  async run({ data, later }) {
    for await (const { id } of data.invoice.each({ where: { status: "open", due: lt(today()) } })) {
      later(sendReminder, { invoice: id });
    }
  },
});
```

One job looks, and one job for each invoice sends. So a mail that fails is tried again alone.

| You write                                | It runs                            |
| ---------------------------------------- | ---------------------------------- |
| `"15 minutes"`, `"6 hours"`              | At even steps from midnight in UTC |
| `"day at 08:00"`                         | Each day                           |
| `"weekday at 08:00"`                     | Monday to Friday                   |
| `"monday at 08:00"`                      | Each Monday                        |
| `"month on 1 at 08:00"`                  | On the first of each month         |
| `"month on the last day at 23:00"`       | On the last day of each month      |
| `["monday at 08:00", "friday at 16:00"]` | At all of them, 24 at most         |

Without `zone`, the times are in UTC. `runsAs` is needed, because nobody starts it. The page about fixed times also says what happens when a run takes too long, and how to test it.

## Errors and retries

If `run` throws, the job is tried again after a pause: up to 5 seconds, then up to 10, 20 and so on, up to an hour. The real pause is a random part of that, so that jobs that failed together do not come back together. After 10 tries it has failed for good.

| You want                        | You write                                   |
| ------------------------------- | ------------------------------------------- |
| Fewer tries                     | `tries: 3`                                  |
| To try for a time, up to 7 days | `tryFor: "2 days"`                          |
| To stop at once                 | `job.giveUp("The address does not exist.")` |
| To end a call when time is up   | `fetch(url, { signal: job.signal })`        |

A record that is not there, or that the job may not see, ends it at once too: another try would not help.

**Write the text of `giveUp` out in your code.** It stands in the window, in the log and in `fw-dev jobs`, so it must not hold what a customer typed. What changes goes into the values, with the same rules as in [`log`](../online/logs.md#your-own-lines), and stands in the log alone:

```ts
job.giveUp("The address does not exist.", { invoice: input.invoice });
```

**A job can run twice.** If a server dies after the mail went out and before the job is marked as done, another one tries again. `job.id` is the same in each try, so give it to whoever you call. Most services take it as an idempotency key and do the work once.

## Jobs that change data

With `writes`, a job can change records. Its changes and its end are saved together, so they happen exactly once.

```ts title="jobs/repeat.ts"
import { date, id, job } from "@unpublished/sdk";

export const repeat = job("invoice.repeat", {
  input: { invoice: id("invoice", { required: true }), due: date({ required: true }) },
  writes: ["invoice"],
  async run({ input, data }) {
    const { customer, email, total } = await data.invoice.get(input.invoice);
    await data.invoice.create({ customer, email, total, due: input.due });
  },
});
```

- **It needs a right with its name:** `allow("invoice.repeat")` in a role of whoever starts it, or in its `runsAs`. It covers every change that `writes` names, so `allow("invoice.create")` is not needed for it, and would [open more](./routes.md#changing-data). What the job reads needs its own right.
- **It has 5 seconds, and calls no other server,** because it can run several times before it is saved. Do both by writing two jobs: the first saves, and starts the second with `later`.

## Whose rights it has

A job runs for the person who caused it, with the rights that they have at that moment. Take their role away, and their waiting jobs can read no more than they can.

With `runsAs: "mailer"`, it has the rights of that role instead. It needs one if nobody is signed in: after a webhook, in an open route, and in `every`.

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.receive"), allow("invoice.repeat")],
});
```

```ts title="access/mailer.ts"
import { allow, defineRole } from "@unpublished/sdk";

/** No person has this one. */
export const mailer = defineRole("mailer", {
  grants: [allow("invoice.read", { fields: ["email", "status", "due"] })],
});
```

Use `id("invoice")` for a record in the input, and never `string()`. Then the framework makes sure that whoever starts the job may see that record.

## Testing

In a test no job runs by itself. `app.settle()` runs all that are due, and gives those that did not succeed. `fake` puts something in the place of a service:

```ts title="tests/receipt.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fake, testApp } from "@unpublished/testing";
import { mail } from "../services/mail.ts";

const sent: string[] = [];
let isDown = false;
const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [
    fake(mail, {
      async send({ text }) {
        if (isDown) {
          throw new Error("Nobody answers.");
        }
        sent.push(text);
      },
    }),
  ],
});

test("a paid invoice has a receipt, also if the mail is down at first", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const { id } = await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  assert.deepEqual(await app.settle(), []);
  assert.deepEqual(sent.splice(0), ["You have a new invoice."]);

  await ana.post(`/invoices/${id}/pay`);
  isDown = true;
  const [waiting] = await app.settle();
  assert.equal(waiting?.state, "waiting");

  isDown = false;
  assert.deepEqual(await app.settle({ after: "5 seconds" }), []);
  assert.deepEqual(sent, ["Thank you for paying, Harbor!"]);
});
```

`settle({ after: "30 days" })` moves the clock first, so you can test a job that waits for a month.

## Failed jobs

While you develop, the window of `dev` says how each job ended. On a server, the log has `job.failed_try` and `job.failed`. These commands work everywhere:

```sh
npx fw-dev jobs
npx fw-dev jobs --schedules
npx fw-dev jobs retry <id>
npx fw-dev jobs retry --name=invoice.sendReceipt
```

A job that has failed for good stays for 30 days. See [`fw-dev jobs`](../reference/cli/jobs.md).

| `code`                | What happened                                                             | What to do                                                 |
| --------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `job.failed`          | Your code threw an error. The log names the place in your code, if it can | Repair it, then `jobs retry`                               |
| `job.given_up`        | Your code called `giveUp`, with the text behind the code                  | Repair what the text says, then `jobs retry`               |
| `data.not_found`      | The record is gone, or the job may not see it                             | Look at the role in `runsAs`                               |
| `access.denied`       | No role allows it                                                         | Allow what it reads, and with `writes` the name of the job |
| `job.needs_role`      | Nobody was signed in when it was started                                  | Give the job `runsAs`                                      |
| `job.too_slow`        | One try took more than 15 minutes                                         | Split the work with `later`                                |
| `job.too_many`        | Jobs start each other without an end                                      | Look for a circle                                          |
| `job.worker_lost`     | The server stopped in the middle of a try                                 | Nothing. It is tried again                                 |
| `job.handler_missing` | The app has had no job of this name for 24 hours                          | Bring the job back, then `jobs retry`                      |

## Options

Only `run` is needed. The name in front is a collection, a dot and a word: `"invoice.sendReceipt"`.

| Option   | Type                          | Default           | What it does                                                                 |
| -------- | ----------------------------- | ----------------- | ---------------------------------------------------------------------------- |
| `run`    | function                      | needed            | Your code. What it returns is not used                                       |
| `input`  | fields                        | none              | What `later` has to give. The types are those of [routes](./routes.md#input) |
| `writes` | list of collections or fields | only reads        | What it changes                                                              |
| `runsAs` | name of a role                | whoever caused it | Whose rights it has                                                          |
| `tries`  | 1 to 10                       | 10                | How often it is tried                                                        |
| `tryFor` | time, up to `"7 days"`        | off               | For how long it is tried, in place of `tries`                                |
| `upTo`   | number, up to 10,000,000      | 100,000           | How many jobs may follow from one request                                    |
| `calls`  | list of actions               | none              | The actions that it runs with `run`. With `writes`                           |
| `emits`  | list of events                | none              | The events that it emits. With `writes`                                      |
| `rounds` | rules by name                 | none              | How `round` and `divide` round amounts                                       |

`every` has the same without `input` and `upTo`, and also `zone`.

## What `run` gets

| Name                   | What it is                                                                                                 | When                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `input`                | What `later` gave                                                                                          | Always. In `every`, `due` stands there: `{ first, last }` |
| `data`                 | The records                                                                                                | Always. It changes them only with `writes`                |
| `can`                  | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do) | Not with `runsAs`                                         |
| `use`                  | Gives a service                                                                                            | Always                                                    |
| `log`                  | Writes to the [log](../online/logs.md#your-own-lines), with the number of the request that caused the job  | Always                                                    |
| `measure`              | Runs a function, and changes nothing in a job                                                              | Always                                                    |
| `later`                | Starts more jobs, once this one is done                                                                    | Always                                                    |
| `job`                  | `id`, `try` from 1 on, `signal` and `giveUp`                                                               | Always                                                    |
| `now`                  | When this try began, as an ISO text                                                                        | Always                                                    |
| `workspace`            | The ID of the company                                                                                      | Always                                                    |
| `linkTo`               | The whole address of a path, for a mail                                                                    | Always                                                    |
| `settings`             | The settings of the plugin                                                                                 | In a plugin                                               |
| `round`, `divide`      | Exact amounts, by a rule in `rounds`                                                                       | With `rounds`                                             |
| `run`, `emit`, `newId` | Runs an action, emits an event, makes an ID                                                                | With `writes`                                             |

## Limits

| What                        | Limit                                                                      |
| --------------------------- | -------------------------------------------------------------------------- |
| Jobs at once                | 5 for each server. `APP__CORE__JOB_PLACES` takes 0 to 100, and 0 is none   |
| One try                     | 15 minutes, and 5 seconds with `writes`                                    |
| Jobs that one change starts | 100                                                                        |
| Jobs that one job starts    | 10,000, and 100 with `writes`                                              |
| Input of a job              | 16 KB as JSON. For more, give an ID                                        |
| When the app stops          | Running jobs have 30 seconds. After that, another server begins them again |

## Coming from BullMQ

| BullMQ with NestJS                       | Here                                               |
| ---------------------------------------- | -------------------------------------------------- |
| `BullModule.forRoot()`, Redis            | Nothing. The jobs are in your database             |
| `BullModule.registerQueue()`             | Nothing                                            |
| `@Processor()`, `WorkerHost`             | `job("invoice.sendReceipt", { run })`              |
| `queue.add("receipt", data)`             | `later(sendReceipt, { invoice })`                  |
| `delay: 60_000`                          | `{ after: "1 minute" }`                            |
| `attempts`, `backoff`                    | `tries` or `tryFor`. The pauses grow by themselves |
| `UnrecoverableError`                     | `job.giveUp("…")`                                  |
| `concurrency`                            | `APP__CORE__JOB_PLACES`, for each server           |
| `@Cron()`, job schedulers                | `every`                                            |
| An outbox table, so that no job is lost  | Built in                                           |
| Priorities, progress, flows, a dashboard | Not there                                          |

## Related

- [Routes](./routes.md)
- Reference: [`job`](../reference/sdk/job.md) and [`fw-dev jobs`](../reference/cli/jobs.md)
- Reference: [Settings](../reference/settings.md)
