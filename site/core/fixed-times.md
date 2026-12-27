# Work at fixed times

`every` is a [job](./jobs.md) that starts by itself: each morning, each Monday, every 15 minutes. It runs once for each time and each company, however many servers there are.

```ts title="jobs/morning.ts"
import { every, lt, today } from "@unpublished/sdk";
import { chat } from "../services/chat.ts";

export const morning = every("weekday at 08:00", "invoice.countLate", {
  zone: "Europe/Berlin",
  runsAs: "messenger",
  async run({ data, use }) {
    const late = await data.invoice.count({ status: "open", due: lt(today()) });
    await use(chat).say(`Late invoices: ${late}`);
  },
});
```

Export it from a file in `jobs/`. There is no cron to set up on a server, and no lock so that only one of them does it. The service `chat` and the role `messenger` are those of [Events](./events.md).

## Times

| You write                                | It runs                               |
| ---------------------------------------- | ------------------------------------- |
| `"15 minutes"`, `"6 hours"`              | At even steps from midnight in UTC    |
| `"day at 08:00"`                         | Each day                              |
| `"weekday at 08:00"`                     | Monday to Friday                      |
| `"monday at 08:00"`                      | Each Monday                           |
| `"month on 1 at 08:00"`                  | On this day of each month that has it |
| `"month on the last day at 23:00"`       | On the last day of each month         |
| `["monday at 08:00", "friday at 16:00"]` | At all of them, 24 at most            |

- **Steps have to divide a day evenly:** 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20 or 30 minutes, and so on, and 1, 2, 3, 4, 6, 8, 12 or 24 hours.
- **`zone`** is a name such as `"Europe/Berlin"`. Without it, the times are in UTC. It changes nothing for steps.
- **`today()` is the day in UTC,** whatever `zone` says. In Berlin that makes a difference only between midnight and 02:00.
- **When the clocks change:** a time that they jump over comes as much later, so 02:30 becomes 03:30. A time that comes twice counts once.

`check` shows the next three times of each, so you see at once whether you meant that:

```text
invoice.countLate runs next at 2026-12-28 08:00, 2026-12-29 08:00, 2026-12-30 08:00 (Europe/Berlin)
```

## Many records

A run looks, and starts a job for each record. Then one that fails is tried again alone, and the others are done:

```ts title="jobs/first-reminder.ts"
import { both, every, gte, id, job, lte } from "@unpublished/sdk";
import { chat } from "../services/chat.ts";

export const remindOfOne = job("invoice.remindOfOne", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "messenger",
  async run({ input, data, use }) {
    const { customer, status, due } = await data.invoice.get(input.invoice);
    if (status === "open") {
      await use(chat).say(`${customer} had to pay on ${due}.`);
    }
  },
});

const zone = "Europe/Berlin";
/** The day a week before this time, in the zone of the team. */
const weekBefore = (time: string) =>
  Temporal.Instant.from(time).toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 7 }).toString();

export const remind = every("day at 09:00", "invoice.remind", {
  zone,
  runsAs: "messenger",
  async run({ data, later, due: { first, last } }) {
    const days = both(gte(weekBefore(first)), lte(weekBefore(last)));
    for await (const { id } of data.invoice.each({ where: { status: "open", due: days } })) {
      later(remindOfOne, { invoice: id });
    }
  },
});
```

**It asks for all days from `due.first` to `due.last`,** and not for `today()`. On most days these are the same. After a pause, one run stands for several days, and with `today()` everybody whose day was in between would never hear anything.

A run starts 10,000 jobs at most, and 100 with `writes`. For more, let it start one job that takes the first part and starts itself with the place where it stopped.

## What happens if

| If                                         | Then                                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| No server ran for three days               | One run stands for all that was missed, as soon as a server runs                                    |
| A run is not over when the next time comes | That time is left out. There are never two runs at once                                             |
| A run throws an error                      | It is [tried again](./jobs.md#errors-and-retries), as every job. While it waits, times are left out |
| A run has failed for good                  | It stands in the list of failed jobs. The next time comes all the same                              |
| You change the times                       | They count from the start of the new version on. No day gets a second run                           |
| You take it out of the code                | It ends, and nothing fails                                                                          |
| There are several companies                | Each has a run of its own, with its own records                                                     |

**`due` says for which times a run stands:** `{ first, last }`, two ISO texts in UTC. They differ if some were missed. It is the same in each try, so if the day matters, ask for everything from `first` to `last`, as [above](#many-records), and not for now.

## Options

`every(times, name, code)`. The name is a collection, a dot and a word. In `code`:

| Option   | Type                          | Default    | What it does                                           |
| -------- | ----------------------------- | ---------- | ------------------------------------------------------ |
| `run`    | function                      | needed     | Your code                                              |
| `runsAs` | name of a role                | needed     | Whose rights it has, because nobody starts it          |
| `zone`   | name of a time zone           | `"UTC"`    | The zone of the times                                  |
| `writes` | list of collections or fields | only reads | What it [changes](./jobs.md#jobs-that-change-data)     |
| `tries`  | 1 to 10                       | 10         | How often it is tried                                  |
| `tryFor` | time, up to `"7 days"`        | off        | For how long it is tried, in place of `tries`          |
| `calls`  | list of actions               | none       | The actions that it runs. With `writes`                |
| `emits`  | list of events                | none       | The [events](./events.md) that it emits. With `writes` |
| `rounds` | rules by name                 | none       | How `round` and `divide` round amounts                 |

`run` gets what [every job](./jobs.md#what-run-gets) gets, but `due` in place of `input`.

## Test it

A company in a test has all its times from the beginning. `settle` with `after` moves the clock, and runs what is due then:

```ts title="tests/fixed-times.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fake, testApp } from "@unpublished/testing";
import { chat } from "../services/chat.ts";

const said: string[] = [];
const app = await testApp(join(import.meta.dirname, ".."), {
  fakes: [
    fake(chat, {
      async say(text) {
        said.push(text);
      },
    }),
  ],
});

test("the team hears each week how many are late, once after a pause", async () => {
  const ana = await (await app.workspace()).member({ roles: ["office"] });
  await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2020-01-01",
  });
  assert.deepEqual(await app.settle({ after: "7 days" }), []);
  assert.deepEqual(said, ["Late invoices: 1"]);
});

test("nobody is forgotten whose day was in the pause", async () => {
  app.clock.set("2026-03-02T09:00:00Z");
  const ana = await (await app.workspace()).member({ roles: ["office"] });
  await ana.run("invoice.create", {
    customer: "Bridge",
    email: "bridge@example.com",
    total: { amount: "80.00", currency: "EUR" },
    due: "2026-03-01",
  });
  await app.settle({ after: "10 days" }); // One run, for the days from 24 February to 5 March.
  assert.ok(said.includes("Bridge had to pay on 2026-03-01."));
});
```

The clock moves in one step. So one run stands for the whole week, as after a pause without a server.

## See what runs

```sh
npx fw-dev jobs --schedules
```

It shows for each when the next time is, how the last run ended, and how many were left out. What is late or has failed comes first. See [`fw-dev jobs`](../reference/cli/jobs.md).

**You cannot start a run by hand.** If you want that, let the run start an ordinary job, and start that job from a route too.

## Errors

| `code`                 | When                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `job.invalid_schedule` | At the start: a time or a zone that cannot be. The message says what is possible in its place |

All others are those of [jobs](./jobs.md#failed-jobs).

## Coming from NestJS

| NestJS                                                | Here                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| `ScheduleModule.forRoot()`                            | Nothing                                                     |
| `@Cron("0 8 * * 1-5", { timeZone: "Europe/Berlin" })` | `every("weekday at 08:00", …, { zone: … })`                 |
| `@Interval(900_000)`                                  | `every("15 minutes", …)`                                    |
| `@Timeout(5000)`                                      | [`later`](./jobs.md#start-a-job) with `after`               |
| A lock in Redis, so that one server does it           | Built in                                                    |
| `SchedulerRegistry`, times that a person sets         | Not there. A run every few minutes can look for what is due |

## Related

- [Jobs](./jobs.md) · [Events](./events.md) · [Services](./services.md)
