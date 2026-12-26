# RFC 62: Work that happens later

Status: accepted

Stories: S-108.6, S-084.1 to S-084.3, and the part of S-035 that RFC 43 has

Decisions used: BEH-02, BEH-03, BEH-20, FND-12, FND-20, AUT-01, TEN-01 (Agreed); BEH-12 (Recommended). SHR-06 needs a test and is not used

## What a developer writes

**A job,** and the event that starts it. When an invoice is paid, the customer gets a receipt:

```ts
// jobs/receipt.ts
export const sendReceipt = job("invoice.sendReceipt", {
  input: { invoice: id("invoice", { required: true }) },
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
  async run({ data, later }) {
    // `remind` sets `remindedAt` in the change that starts the letter, so nobody gets two.
    const late = { status: "open", dueOn: lte(today(-7)), remindedAt: empty() };
    for await (const invoice of data.invoice.each({ where: late })) later(remind, { invoice: invoice.id });
  },
});
```

**In a route that may change something,** such as a `POST`, `later(sendReceipt, { invoice }, { after: "2 hours" })` does the same. The job is an import, so the editor knows its input, and a mistake in the name does not compile.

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

- **`job(name, code)`** is work that is tried again until it succeeds, up to 10 times. Its function gets what a route gets: `input`, `data`, `use`, `run`, `later` and `log`, and `job` with its ID, the number of the try, a `signal` and `giveUp(why)`. It only reads. To call another server is allowed here, and `job.id` is the same in every try, so the other side can drop a repeat. `workspace` and `linkTo` are there too ([RFC 35](./0035-workspaces.md) rules 49 to 52).
- **A job with `writes`** changes records, like a route with `writes`: it is an action under the same name, which nobody can call from outside. If the app has an action with this name too, that is `job.duplicate_name`. Its changes, its events, the jobs that it enqueues and its own end are one transaction. So it happens exactly once, whatever crashes. It has 5 seconds and cannot call another server. A job that has to do both calls out first, and then uses `run` or `later`.
- **`later(job, input, { after })`** enqueues a job. In a change, it is saved with the change or not at all. In a job, all that it enqueued is saved together with its end. So a crash in the middle leaves no half list, and nobody is reminded twice. In a route without `writes`, all of it is saved in one transaction when the handler is done, before the answer.
- **`GET`, `HEAD` and `QUERY` have no `later`.** A job is a change too, only a later one, and a click on a link must not start it. The type does not have it there. Through a service, or in JavaScript, it is `action.undeclared`, and nothing is enqueued. So a token that may only read starts no job either.
- **`on(events, follow)`** says which jobs follow an event. `follow` runs while the change is saved, so it gets only the event and `later`, no `data`, and may not be `async`. An event has `name`, `record`, `version`, `at` and `changed`, the names of the changed fields, and never a value. A plugin gets in `changed` only the fields that its role may read. If none is left of an `updated`, it does not hear of it. There are those that code emits, and for each collection `created`, `updated`, `deleted` and `restored`, once for each record in a change. RFC 43 rules 68 to 76 have the details.
- **`every(times, name, code)`** is a job with fixed times: `"15 minutes"`, `"6 hours"`, `"day at 08:00"`, `"monday at 08:00"`, `"weekday at 08:00"`, `"month on 1 at 08:00"`, `"month on the last day at 23:00"`. `zone` names the zone. Without it, that is the zone of the company, which is `UTC` until a company can have another. It runs for each company by itself. With `for: "system"`, it will run once, in the system workspace, and `data` holds the records of that one alone. There is no such workspace yet, so it is refused as "not possible yet". No run ever has the records of several companies. RFC 43 rules 77 to 93 have the details.

## How it works

- **For whom a job runs:** with `runsAs` for that role alone, in a plugin for its role, and otherwise for the person who caused it, with the rights of the moment when it runs ([RFC 43](./0043-jobs.md) rules 12 to 15). A receipt must go out also if whoever took the payment has left since, so it needs `runsAs`. `every` cannot do without it.
- **An ID in the input of a job is looked up first.** The job may see more than whoever started it. So before a job that runs with other rights is saved, each ID in its input is read with the rights for which the calling code runs, as in an action ([RFC 23](./0023-running-an-action.md) rules 11 to 13). In a route, an action and a hook of the app that is the person who asks, also if the action has `runsAs`, and in a hook of a plugin the role of the plugin. In a job with `runsAs` it is that role, also if it starts the job of another role. An ID that is hidden or not there gives `data.not_found`, and nothing is enqueued. `asRole: true` at the field says on purpose that the role of the new job counts. [RFC 43](./0043-jobs.md) rule 55 has the details, also for open routes and for an ID that the request itself has named. Only `on` needs no look: it has nothing but the ID of the record that was changed.
- **On an open route and on a signed one, nobody is the caller.** IDs are read with the `runsAs` of the route, and without one none is found. A job without `runsAs` of its own cannot be enqueued there: `job.needs_role`, with the name of the job in the log.
- **`on` needs no relay.** RFC 7 lets a relay read each event after the commit and make jobs from it. But a running app knows its own `on`, so the change writes the rows of the jobs itself. That is one step less that can be late, and no table more to clean. BEH-02 holds: the row of the job is the promise that is saved with the data.
- **If `follow` throws,** the change fails, as with any error in its code. Otherwise a receipt would be lost and nobody would hear of it. It can do so little that a test finds this.
- **All that follows from one request ends at 100,000 jobs.** A job can change a record, and that change can start the same job again: through `on`, through `later` in an action, or because the job starts itself. Sometimes a record is enough for that, such as a folder that a member puts into its own subfolder. So nobody has to tell a circle from large work:
  - **One count for each beginning,** which is a request, a run of a schedule, or a command. Each job knows its beginning: the number in `sys_job.request`, which it hands on. What the request itself starts is not counted. `sys_job_count` has one row for it as soon as one of its jobs starts others, and the transaction that enqueues them raises the number, as its last statement before it is saved. So the count is exact over all servers.
  - **Nothing is left out in silence.** If a job would go over the count, by `later` or by a change that starts others, that transaction fails and nothing of it is saved. The job has then failed with `job.too_many`, at once and without another try. It stands in the list of failed jobs, and `frame jobs retry` goes on with a new count. So the rest of an import is not lost, and no total stays wrong without a word.
  - **Larger work says so:** `job("payment.import", { upTo: 1_000_000, … })`. The number of the first job in the chain that states one counts, up to 10,000,000 (RFC 43 rule 66).
  - **The same name 32 times in one chain** is an end too, in the same way, so a record that starts itself does not send 100,000 mails. A total that goes up a tree of four levels is far below that. A job that hands on the rest does not count for it: it enqueues one single job of its own kind with `later` in its own code.
  - **What is meant to go on for ever is a schedule.** A job that starts itself again each day, through an action, fails after 32 days. `every` has no end.
- **Many records at once:** a change of 500 invoices can start 500 jobs. These do not count for the 100 that its own code may enqueue. `follow` has 10 for each event.
- **There is no order.** Two jobs can overtake each other. Whoever needs the newest state reads the record, and `event.version` says which change it was.
- **A plugin** hears only of collections of which its role may read every record. The manifest names its events, jobs and times. The app can change them: `replace("job csat.recount", { every: "day at 05:00" })`, and `remove("job csat.recount")`.
- **A rule around jobs** is the `around` of [RFC 60](./0060-around.md): `around("job invoice.*", async ({ job, log }, next) => { … })`. `*` alone still means all routes.
- **A schedule is one row for each company** in `sys_schedule`: the next time, the last run with when it was due and when it began, and how many times were left out since. How that run ended says its job. When it is due, one transaction writes an ordinary job and moves the row on to the next time.
  - **Each run is a job of its own, with an ID of its own,** the same in all its tries. So `key: job.id` is new each day. A run that failed for good stays in the list and can be started again, and the next day comes all the same.
  - **There are never two runs at once.** If a run has begun and is not over when the next time comes, also while it waits for another try, that time is left out, and the row says so. If it has not begun yet, it stands for both: a server that was away for three days makes one run for all of them, and `due.first` and `due.last` say for which times. A failed run is started again only when no other one is going on.
  - **Who writes the rows:** a new company gets its rows when it is made. For those that are there already, a server of the release that decides adds what is missing, 1,000 companies at a time. The first run is at the next regular time, and never for one that has passed, also if the schedule was gone for a while.
  - **Two releases side by side:** the newer one decides as long as one of its servers runs, by the list of servers (RFC 43 rule 85), and only its servers make a schedule due. A date that had its run gets no second one. A schedule that this release no longer has is not due any more, and nothing fails. If it comes back, it begins with its next time.
  - **More than 10,000 in one run:** a schedule has no input, so it cannot say where it stopped. It enqueues one ordinary job, which hands the rest on to itself.
- **In a test,** `settle()` runs all that is due, and `settle({ after: "2 hours" })` first moves the clock. It gives what went wrong (RFC 43 rule 52).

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

- **The table of jobs holds only open work.** A done job is deleted in place of being marked. With 100 jobs a second, 7 days would be 60 million rows or 25 GB, and RFC 43 removes only 1,000 a minute for each process, which is 17 a second. Deleting takes no longer than marking. A process that lost its job to another one finds no row any more, and that counts like a wrong token: it saves nothing. The numbers and the log still count each job. A failed one stays for 30 days, and removing them goes on until none is left over.
- **There is no outbox to empty.** What code emits stands with the change in the history (RFC 63). Webhooks get an ordered list of their own, which is written only if somebody reads it. Live updates look at the history ([RFC 68](./0068-live-updates.md)).
- **More servers bring more places,** and need no setting up between them ([RFC 65](./0065-several-servers.md)). Each process runs 5 jobs at once (`core.jobPlaces`). A server can also do nothing but jobs, or none. A process that finds nothing for a minute asks once a second and no longer five times, so 50 idle servers send 50 small questions a second. One that enqueues something looks at once.
- **8 o'clock for 50,000 companies** is 50,000 rows that become due at the same moment. One process makes them due in about 4 seconds, and writing their jobs comes on top, which we have not measured. They are done by turns, and a large company gets three quarters of the places at most. With 4 servers and 0.1 seconds for each, it takes about 4 minutes. `every("day at 03:00", …, { within: "1 hour" })` will spread them, the same company always at the same minute. It is not possible yet.
- **Behind PgBouncer or ProxySQL** it works in the same way: no `LISTEN`, no lock that a connection keeps.
- **`each` reads page by page,** each page in a short transaction, so a large table holds up nobody.

- **A limit for one kind of job,** `atOnce`, counts over all servers. Whoever takes such a job locks the row of its name in `sys_job_name` for that moment, and counts those that run. So it is exact, and only jobs with `atOnce` pay for it. A kind that is full is passed over when jobs are taken, so it holds up no other job of its company. A company with a database of its own counts for itself. After a crash, a lost job still counts for up to 60 seconds.

## What we decided

| Question                                                     | Answer                                                                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why does `on` not simply run any code?                       | It would run in the middle of the change, or after it and get lost. A job is tried again, can be seen, and has a name that a new release still knows                 |
| Two releases side by side?                                   | A change that an old server saves starts only the jobs that the old release knows. A job that a server does not know waits for one that does                         |
| A time that cannot be, such as every 5 hours or 31 February? | A problem in the check, as S-084.1 says. It also shows the next three times                                                                                          |
| A new time for a schedule?                                   | The release that came last decides. There is never a second run for one date                                                                                         |
| A job that has failed for good?                              | It stands in a list with its code and without values. `frame jobs` shows it, and `frame jobs retry <id>` starts it again. For members, that comes with a screen      |
| A company that is closed for now?                            | Nothing runs. When it is open again, one run stands for all missed times                                                                                             |
| At most so many at once, for a slow server outside?          | `atOnce: 4` in the job. It holds for all servers together, see below                                                                                                 |
| A job that is paused, or runs into a refused action?         | It waits until the switch ends, and no try counts (RFC 63). If its code catches `system.switched_off` and comes to its end, it is done: that was its author's choice |
| A job of a company that asks too much?                       | It gets every tenth turn of its company for a connection (RFC 64). So it is slow and never stands still                                                              |
| Live updates and webhooks?                                   | Live updates: [RFC 68](./0068-live-updates.md). Webhooks come next, with the ordered feed. `on` does not read it                                                     |

## Where it ends

Calculated with these two limits, without a database:

| Case                                                                     | Jobs                                                              |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| A change of one invoice starts the job for 20 others, each does the same | Ends at 99,981                                                    |
| One record that starts itself                                            | Ends at 32                                                        |
| A folder in its own subfolder, with 100 files to look at in each round   | Ends at 99,991                                                    |
| The same, and a second job leads back to the first                       | Ends at 100,000                                                   |
| An import of 25,000 payments with receipts                               | All 50,003                                                        |
| 50,000 reminders                                                         | All 50,006                                                        |
| 9,999 payments, each with a total that goes up four levels               | All 49,996                                                        |
| 25,000 of these, or 50,000 with receipts                                 | Needs `upTo`. Without it, some jobs fail and can be started again |

100,000 open jobs are about 50 MB. Jobs of one beginning that enqueue at the same moment wait for each other at the row of the count, for as long as saving takes. Other requests never wait there. How much this slows a large import is not measured, and slice 2 does that.

## Order of building

|     | Slice                                                                                   | Needs                       |
| --- | --------------------------------------------------------------------------------------- | --------------------------- |
| 1   | The worker of RFC 43 runs `job()`, as a kind of the registry. Done jobs go at once      | RFC 59, 1; the row of a job |
| 2   | `later` with the job itself, in routes, actions and jobs, and for requests with a token | 1                           |
| 3   | `on`, also for `created`, `updated`, `deleted` and `restored`                           | 2, RFC 63, 1                |
| 4   | `every`: the times, then the runs, then what S-084.3 shows. `each` is built             | 2                           |
| 5   | `writes` in a job                                                                       | 1, RFC 58, 3                |
| 6   | `atOnce`                                                                                | 1                           |
| 7   | `around` for jobs, `replace` and `remove`, the command `jobs`                           | 1, RFC 60, 1                |

After slice 4, the receipts and reminders of the example product run. [RFC 43](./0043-jobs.md) has the steps of the engine, from A to K, and what holds until each of them.

**Tried:** the types of the four functions with TypeScript 7, what RFC 43 lists, and this, on a busy computer with 2 processors for each database:

|                                                 | PostgreSQL 16  | MariaDB 11.8   |
| ----------------------------------------------- | -------------- | -------------- |
| The end of a job, marked as done or deleted     | 3.9 or 3.7 ms  | 3.3 or 3.0 ms  |
| One done row, with its indexes                  | 480 bytes      | 392 bytes      |
| Taking jobs, without and with 500,000 done rows | 0.4 and 0.3 ms | 0.4 and 0.4 ms |
| 50,000 schedules made due by one process        | 3.9 s          | 3.5 s          |
| A job that ends with 1,000 new ones             | 65 ms          | 52 ms          |

So done rows do not slow down taking. They only fill the disk. **Not tried:** all of it together with several servers, and behind a program that shares connections. The first slices do that, with 1, 2 and 4 servers.

## Changes

- 2026-12-26, by RFC 43 rule 52: `settle` takes `after` in place of `until`. `clock.set` and then `settle()` do the other.
- 2026-12-26, by RFC 43 rules 62 to 99: which release makes a schedule due, who adds its rows, what the row holds, that a failed run is refused and does not wait while another one is going on, and what is not possible yet.
- 2026-12-26, the example at fixed times: the invoice remembers its reminder. With a window of days, an invoice that was sent late got none (#1616).
- 2026-12-26, by RFC 68: live updates look at the history, and only webhooks need the ordered list.
