# Jobs, fairness and timers

One SQL job store can serve many workspaces fairly, if work is queued in lanes and old transactions are kept away from it. The basic flow of outbox, relay, claim and lease is on "Jobs, cache and sessions". Numbers are starting defaults.

## Life of a job

| State    | Meaning                                                   | Next                             |
| -------- | --------------------------------------------------------- | -------------------------------- |
| waiting  | Due later, or blocked by an earlier job with the same key | ready                            |
| ready    | Can be claimed                                            | running                          |
| running  | A worker holds a lease                                    | `done`, `waiting`, `failed`      |
| done     | Kept 7 days                                               | Deleted                          |
| failed   | Out of attempts, or a permanent error. Kept 30 days       | Retried or dismissed by a person |
| canceled | Stopped on request                                        | Deleted after 7 days             |
| parked   | On hold, with a reason                                    | `waiting` or deleted             |

Finished rows move to a history table, which keeps the claim index small. The admin lists failed jobs with input, error and attempts. This is the dead-letter list.

**Parked** work has one of four reasons: the workspace is paused or moving, its plugin was removed, a backup was restored, or an operator stopped it. Outbox rows and timers can be parked too. Restored work never runs until a person releases it.

**What a job carries:** handler and version, format number, workspace, subject, actor, cause, depth, trace and input. Access is checked when it runs. If its principal is inactive, it fails without retries.

**The outbox row stays** until the job reports completion, then is removed after 7 days. An event can also require confirmation, as erasure does: it is complete only when every subscriber's job is done.

The relay gives feed positions after commit (CON-09). Consumers read by position, never by ID or time, so a slow transaction is not skipped.

## Queues, priority and fairness

There are three classes: `interactive`, `normal` and `bulk`. Each has reserved worker slots, so bulk work cannot starve a password email.

Within a class, each workspace has lanes. A worker:

1. picks the active lane that was served longest ago, skipping locked ones,
2. takes up to 20 ready jobs from it,
3. updates the lane's running count and commits.

A workspace that reaches its share waits only while others have work (SHR-03). [Amazon SQS fair queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-fair-queues-detailed.html) make the same choice: a heavy tenant is served later, not blocked. An optional hard cap protects a fragile outside service.

In early tests on PostgreSQL, one lane was a bottleneck, and one shared list starved small workspaces behind a large backlog.

The default is therefore eight lanes. A workspace cap below eight uses that many lanes. MariaDB has not been measured.

## Protecting the store

A transaction that stays open for long slows the store. In an early test throughput fell sharply, probably because PostgreSQL could not remove finished rows. Therefore:

- Long exports and reports use a replica or short transactions.
- The health check reports the oldest open transaction.
- Busy installations put the job store in its own database. The outbox stays with the data.

On Galera, all claimers use one node. MariaDB's [list of limitations](https://mariadb.com/docs/galera-cluster/reference/mariadb-galera-cluster-known-limitations.md) does not mention `SKIP LOCKED`, so we do not rely on it across nodes. A cluster test must prove that a double claim fails.

## Leases and repeats

A lease lasts 60 seconds and is renewed every 20. Each claim gets a new token, and finishing needs the current token. That protects the job row only. A late worker may already have sent an email. "Exactly once" cannot be promised across two systems, so handlers choose one of these:

| Effect                       | How to make a repeat safe                                            |
| ---------------------------- | -------------------------------------------------------------------- |
| Database change              | Run an action with the job ID as its key                             |
| Outside service with keys    | Send the job ID as the key                                           |
| Outside service without keys | Record the attempt first. After a crash, ask the service or a person |

CPU-heavy handlers run in a worker thread. Otherwise they block the lease renewal.

## Retries

- The delay is random between zero and a limit that doubles from 5 seconds to 1 hour.
- The default is 10 attempts, over 43 minutes at most.
- A handler can report a permanent error, which skips retries, or name a time to try again.
- A lost lease counts as an attempt, and three in a row fail the job.
- A lease released at shutdown does not count. Leases use database time.

## Long work

A waiting job is canceled at once. A running one gets a signal and stops when its code checks it.

Work beyond 15 minutes is split. The handler saves a cursor, ends, and the job goes back to its lane. Progress is a count and a message, saved at most every 2 seconds.

## Keys and order

- **Unique key:** `keep` ignores the new job, `replace` updates the waiting one, `after` allows one waiting behind the running one.
- **Order key:** jobs with the same key run one at a time, in feed order. A failed job blocks its key, or is skipped, as declared.

## Schedules

A schedule has a cron pattern, a time zone, an overlap rule and a missed-run rule. A unique key of schedule and planned time makes several schedulers safe. The defaults are to skip a run while the last is active, and to run once after downtime.

A daily schedule in the hour that is skipped or repeated by a clock change still runs once. An hourly schedule runs every real hour. When time zone data changes, a job recalculates future schedules and timers.

## Timers

A timer is unique for a record and name. Setting it again replaces it and raises its generation.

1. A scheduler reads due timers in batches and turns each into a job.
2. The job compares the generation and the condition with the record. A stale timer ends quietly and is counted.
3. The action runs with the cause `timer`, as the principal that set it, with access checked again.

Many timers due at the same minute are the real load. They enter the workspace's lanes like other work, and non-urgent ones may declare a spread.

If the principal has lost access, the timer fails visibly and the workspace owner is told.

## Depends on

- BEH-02, BEH-03: outbox and one job system.
- DAT-01, DAT-15: two engines, with one Galera writer.
- SHR-01: workspace shares.
- SHR-06, CON-09: outbox retention and feed order.
- DAT-07: timers are saved with the data.

## Affects

- OPS: metrics for oldest job, stale timers, lost leases and oldest transaction.
- TEN: pausing or moving a workspace pauses its lanes and timers.
- EXP: screens for failed jobs, progress and schedules.
