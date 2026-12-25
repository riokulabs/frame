# RFC 62: Work that happens later

Status: accepted

Stories: S-108.6, S-084.1 to S-084.3, and the part of S-035 that RFC 43 has

Decisions used: BEH-02, BEH-03, BEH-20, FND-12, FND-20, AUT-01, TEN-01 (Agreed); BEH-12 (Recommended). SHR-06 needs a test and is not used

## What a developer writes

**A job,** and the event that starts it. When an invoice is paid, the customer gets a receipt:

```ts
// jobs/receipt.ts
export const sendReceipt = job("invoice.sendReceipt", {
  input: { invoice: id("invoice") },
  runsAs: "mailer",
  async run({ input, data, use, job }) {
    const { email, number } = await data.invoice.get(input.invoice);
    await use(notify).send({ key: job.id, to: email, text: `Invoice ${number} is paid. Thank you!` });
  },
});

export const receipt = on("invoice.paid", ({ event, later }) => {
  later(sendReceipt, { invoice: event.record });
});
```

**At fixed times.** Every morning, each invoice that has been open for 7 days gets a reminder:

```ts
export const reminders = every("day at 08:00", "invoice.findLate", {
  runsAs: "reminders",
  async run({ data, later, due }) {
    // daysBefore is yours
    const late = { status: "open", dueAt: both(gte(daysBefore(7, due.first)), lte(daysBefore(7, due.last))) };
    for await (const invoice of data.invoice.each(late)) later(remind, { invoice: invoice.id });
  },
});
```

**In a route,** `later(sendReceipt, { invoice }, { after: "2 hours" })` does the same. The job is an import, so the editor knows its input, and a mistake in the name does not compile.

NestJS has a package for each part, and you put them together. The same reminders, from its documentation, not run by us:

```ts
@Injectable()
export class Reminders {
  constructor(@InjectDrizzle() private readonly db: Db, @InjectQueue("reminders") private readonly queue: Queue) {}

  @Cron("0 8 * * *", { timeZone: "Europe/Berlin" })
  @OnOneInstance({ key: "reminders" }) // or every server does it
  async start() {
    const late = await this.db.select({ id: invoices.id, orgId: invoices.orgId }).from(invoices).where(/* … */);
    await this.queue.addBulk(
      late.map((data) => ({ name: "remind", data, opts: { attempts: 10, backoff: { type: "exponential", delay: 5000 } } })),
    );
  }
}

@Processor("reminders")
export class ReminderProcessor extends WorkerHost {
  async process(job: Job<{ id: string; orgId: string }>) {
    /* every query names orgId, and nobody asks whether the invoice was paid meanwhile */
  }
}
```

The queue is Redis, beside the database. So the event of a paid invoice also needs an outbox, which NestJS has as one more package, or a crash between saving and queueing loses the receipt. Here all of it is one database and one transaction, each company has its own run at 8 o'clock in its own zone, and `data` holds only its records.

## The four functions

- **`job(name, code)`** is work that is tried again until it succeeds, up to 10 times. Its function gets what a route gets: `input`, `data`, `use`, `run`, `later` and `log`, and `job` with its ID, the number of the try, a `signal` and `giveUp(why)`. It only reads. To call another server is allowed here, and `job.id` is the same in every try, so the other side can drop a repeat.
- **A job with `writes`** changes records, like a route with `writes`: it is an action under the same name, which nobody can call from outside. Its changes, its events, the jobs that it enqueues and its own end are one transaction. So it happens exactly once, whatever crashes. It has 5 seconds and cannot call another server. A job that has to do both calls out first, and then uses `run` or `later`.
- **`later(job, input, { after })`** enqueues a job. In a change, it is saved with the change or not at all. In a job, all that it enqueued is saved together with its end. So a crash in the middle leaves no half list, and nobody is reminded twice.
- **`on(events, follow)`** says which jobs follow an event. `follow` runs while the change is saved, so it gets only the event and `later`, no `data`, and may not be `async`. An event has `name`, `record`, `version`, `at` and `changed`, the names of the changed fields, and never a value. There are those that code emits, and for each collection `created`, `updated`, `deleted` and `restored`.
- **`every(times, name, code)`** is a job with fixed times: `"15 minutes"`, `"6 hours"`, `"day at 08:00"`, `"monday at 08:00"`, `"weekday at 08:00"`, `"month on 1 at 08:00"`, `"month on the last day at 23:00"`. The zone is that of the company, unless `zone` names one. It runs for each company by itself, or with `for: "system"` once for all.

## How it works

- **For whom a job runs:** with `runsAs` for that role alone, in a plugin for its role, and otherwise for the person who caused it, with the rights of the moment when it runs ([RFC 43](./0043-jobs.md) rules 12 to 15). A receipt must go out also if whoever took the payment has left since, so it needs `runsAs`. `every` cannot do without it.
- **`on` needs no relay.** RFC 7 lets a relay read each event after the commit and make jobs from it. But a running app knows its own `on`, so the change writes the rows of the jobs itself. That is one step less that can be late, and no table more to clean. BEH-02 holds: the row of the job is the promise that is saved with the data.
- **If `follow` throws,** the change fails, as with any error in its code. Otherwise a receipt would be lost and nobody would hear of it. It can do so little that a test finds this.
- **A circle ends.** A job that `on` started can change a record, and that change can start it again. After 8 such steps from one request, no further job is enqueued, and the log has `job.too_deep` with the names. The changes stay.
- **Many records at once:** a change of 500 invoices can start 500 jobs. These do not count for the 100 that its own code may enqueue. `follow` has 10 for each event.
- **There is no order.** Two jobs can overtake each other. Whoever needs the newest state reads the record, and `event.version` says which change it was.
- **A plugin** hears only of collections that its role may read as a whole. The manifest names its events, jobs and times. The app can change them: `replace("job csat.recount", { every: "day at 05:00" })`, and `remove("job csat.recount")`.
- **A rule around jobs** is the `around` of [RFC 60](./0060-around.md): `around("job invoice.*", async ({ job, log }, next) => { … })`. `*` alone still means all routes.
- **A schedule is one row for each company,** in the table of the jobs, with the next time in it. When the run is over, the same row gets the time after that. A new company gets its rows when it is made. So there are never two runs at once, and a server that was away for three days makes one run for all of them. `due.first` and `due.last` say for which times it stands.
- **In a test,** `settle()` runs all that is due, and `settle({ until: "2027-01-05T08:00" })` first moves the clock.

## What stays, and what changes

RFC 43 stays the engine: one table in the database of the app, taking jobs with a token, 60 seconds that are renewed, tries with growing pauses, a fair turn for each company, and what a new release does with jobs that it does not know. It was tried with 200,000 jobs in one company and 20,000 companies beside it.

| Today                                                                            | From now on                                                                                                          |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `defineJob(name, …)` with `run(ctx, job)`                                        | `job(name, …)` with one object, as in a route                                                                        |
| `ctx.later("name", input, { after: 7200 })`, and `later: ["name"]` in the action | `later(job, input, { after: "2 hours" })`. Only a plugin states its jobs, in its manifest                            |
| `tryFor` in seconds                                                              | A time in words, as everywhere                                                                                       |
| Jobs change records through `ctx.run` alone                                      | Also `writes`. `run` stays, and for both the end of the job is checked in the transaction                            |
| A job cannot enqueue jobs itself                                                 | `later` in jobs, 10,000 at most. Whoever has more hands on the rest to the same job, with the place where it stopped |
| Done jobs stay for 7 days                                                        | They go at once. See below                                                                                           |
| A relay makes jobs from events                                                   | The change does                                                                                                      |

## When it grows

- **The table of jobs holds only open work.** A done job is deleted in place of being marked. With 100 jobs a second, 7 days would be 60 million rows or 25 GB, and RFC 43 removes only 1,000 a minute for each process, which is 17 a second. Deleting takes no longer than marking. The numbers and the log still count each job. A failed one stays for 30 days, and removing them goes on until none is left over.
- **There is no outbox to empty.** What code emits stands with the change in the history (RFC 63). Webhooks and live updates get an ordered list of their own, which is written only if somebody reads it.
- **More servers bring more places,** and need no setting up between them ([RFC 65](./0065-several-servers.md)). Each process runs 5 jobs at once (`core.jobPlaces`). A server can also do nothing but jobs, or none. A process that finds nothing for a minute asks once a second and no longer five times, so 50 idle servers send 50 small questions a second. One that enqueues something looks at once.
- **8 o'clock for 50,000 companies** is 50,000 rows that become due at the same moment. One process makes them due in about 4 seconds. They are done by turns, and a large company gets three quarters of the places at most. With 4 servers and 0.1 seconds for each, it takes about 4 minutes. `every("day at 03:00", …, { within: "1 hour" })` spreads them, the same company always at the same minute.
- **Behind PgBouncer or ProxySQL** it works in the same way: no `LISTEN`, no lock that a connection keeps.
- **`each` reads page by page,** each page in a short transaction, so a large table holds up nobody.

- **A limit for one kind of job,** `atOnce`, counts over all servers. Whoever takes such a job locks the row of its name in `sys_job_name` for that moment, and counts those that run. So it is exact, and only jobs with `atOnce` pay for it. After a crash, a lost job still counts for up to 60 seconds.

## What we decided

| Question                                                     | Answer                                                                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why does `on` not simply run any code?                       | It would run in the middle of the change, or after it and get lost. A job is tried again, can be seen, and has a name that a new release still knows                 |
| Two releases side by side?                                   | A change that an old server saves starts only the jobs that the old release knows. A job that a server does not know waits for one that does                         |
| A time that cannot be, such as every 5 hours or 31 February? | A problem in the check, as S-084.1 says. It also shows the next three times                                                                                          |
| A new time for a schedule?                                   | The newest release that is running decides. There is never a second run for one date                                                                                 |
| A job that has failed for good?                              | It stands in a list with its code and without values. `frame jobs` shows it, and `frame jobs retry <id>` starts it again. For members, that comes with a screen      |
| A company that is closed for now?                            | Nothing runs. When it is open again, one run stands for all missed times                                                                                             |
| At most so many at once, for a slow server outside?          | `atOnce: 4` in the job. It holds for all servers together, see below                                                                                                 |
| A job that is paused, or runs into a refused action?         | It waits until the switch ends, and no try counts (RFC 63). If its code catches `system.switched_off` and comes to its end, it is done: that was its author's choice |
| A job of a company that asks too much?                       | It gets every tenth turn of its company for a connection (RFC 64). So it is slow and never stands still                                                              |
| Live updates and webhooks?                                   | The next designs. They read the ordered feed, and `on` does not                                                                                                      |

## Order of building

|     | Slice                                                                                   | Needs                       |
| --- | --------------------------------------------------------------------------------------- | --------------------------- |
| 1   | The worker of RFC 43 runs `job()`, as a kind of the registry. Done jobs go at once      | RFC 59, 1; the row of a job |
| 2   | `later` with the job itself, in routes, actions and jobs, and for requests with a token | 1                           |
| 3   | `on`, also for `created`, `updated`, `deleted` and `restored`                           | 2, RFC 63, 1                |
| 4   | `every`, `each`, and what S-084.3 shows                                                 | 2                           |
| 5   | `writes` in a job                                                                       | 1, RFC 58, 3                |
| 6   | `atOnce`                                                                                | 1                           |
| 7   | `around` for jobs, `replace` and `remove`, the command `jobs`                           | 1, RFC 60, 1                |

After slice 4, the receipts and reminders of the example product run.

**Tried:** the types of the four functions with TypeScript 7, what RFC 43 lists, and this, on a busy computer with 2 processors for each database:

|                                                 | PostgreSQL 16  | MariaDB 11.8   |
| ----------------------------------------------- | -------------- | -------------- |
| The end of a job, marked as done or deleted     | 3.9 or 3.7 ms  | 3.3 or 3.0 ms  |
| One done row, with its indexes                  | 480 bytes      | 392 bytes      |
| Taking jobs, without and with 500,000 done rows | 0.4 and 0.3 ms | 0.4 and 0.4 ms |
| 50,000 schedules made due by one process        | 3.9 s          | 3.5 s          |
| A job that ends with 1,000 new ones             | 65 ms          | 52 ms          |

So done rows do not slow down taking. They only fill the disk. **Not tried:** all of it together with several servers, and behind a program that shares connections. The first slices do that, with 1, 2 and 4 servers.
