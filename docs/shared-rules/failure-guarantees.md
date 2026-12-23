# Failure guarantees, errors and degradation

A saved change stays saved, a security check never fails open, and everything else degrades in a stated way. Each row below becomes a fault test.

## What is guaranteed

| Failure                         | Guaranteed                                                                                                                | Not guaranteed                                          | Behavior                                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web process dies                | Committed data and its outbox row remain; uncommitted work is rolled back                                                 | The caller may not learn the result                     | Retry with the same idempotency key, kept 24 hours (CON-07)                                                                                                  |
| Connection lost during commit   | The change happened fully or not at all                                                                                   | Knowing which, at once                                  | Look up the commit by its ID before retrying                                                                                                                 |
| Database down                   | No partial writes                                                                                                         | Any service for its workspaces                          | 503; other databases continue                                                                                                                                |
| Restored from a backup          | Nothing is sent again without approval; erasures are replayed                                                             | Changes after the backup                                | The event feed gets a new ID, and old cursors fail with a “resync” error                                                                                     |
| Database fails over             | What the database settings promise                                                                                        | The last transactions, if replication is asynchronous   | Reads that need strong consistency use the new writer                                                                                                        |
| Worker dies                     | Its job runs again after the lease ends                                                                                   | Running only once                                       | Another worker takes it                                                                                                                                      |
| Job driver lost, such as Valkey | Jobs whose outbox row is still kept can be sent again                                                                     | Job order and timing                                    | The relay sends again                                                                                                                                        |
| Cache lost                      | Correct results and access                                                                                                | Speed                                                   | Read from the database                                                                                                                                       |
| File storage down               | Records remain readable and writable                                                                                      | Opening or uploading files                              | File actions return 503                                                                                                                                      |
| Control plane down              | Workspaces with a directory entry younger than 60 seconds keep serving; the local state row still decides writes (TEN-07) | All other work in a workspace, workspace changes, moves | `workspace.unavailable`, 503 ([RFC 35](../rfcs/0035-workspaces.md)). Planned: working on for longer, and a new process that starts from a directory snapshot |
| Key store down                  | Records without encryption; cached keys for a set time                                                                    | Opening secrets in new processes                        | See the encryption page                                                                                                                                      |
| Search engine down              | Writes, and exact filters in SQL                                                                                          | Full-text results, freshness                            | An error that names search, never an empty list                                                                                                              |
| Outside service down            | The saved change and its queued delivery                                                                                  | Delivery time                                           | Retry with growing delays, then hold for a person                                                                                                            |
| Clock wrong on one node         | Leases, timers and feed order (CON-09)                                                                                    | Order of IDs made on that node                          | Leases use database time                                                                                                                                     |

Search must not return an empty list when it fails. A person or agent would read that as "no matches" and act on it.

## The database decides durability

The framework cannot promise more than the database is set to deliver. The state of the app reads the relevant commit and replication settings, and says what a saved change survives: `server` (the loss of one server), `crash`, `nothing` or `unknown` ([RFC 30](../rfcs/0030-what-a-running-app-shows.md)). The deployment guide gives one recommended setting for each engine.

## Keeping sent jobs

An outbox row is not deleted when the relay hands it to a driver. It stays until the job completes, however long that takes. Completed rows are removed after 7 days (SHR-06). This is what makes recovery possible when an outside queue loses its data. Handlers must already be safe to repeat (BEH-02).

## Files and records

A file is uploaded first and then linked by a record. A failure between these steps leaves an unused file, which a daily sweep removes after 24 hours. The opposite order could leave a record that points to nothing.

## Fail closed or degrade

| Group       | Rule                                                    | Examples                                                                    |
| ----------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| Security    | Refuse when unsure                                      | Access policy, token status, workspace status, signature checks, legal hold |
| Correctness | Refuse the write                                        | Version check, uniqueness, validation                                       |
| Usefulness  | Continue and say what is missing                        | Search, previews, presence, AI help, usage counters                         |
| Evidence    | The write and its audit record succeed or fail together | Commit record                                                               |

There is one deliberate exception. The directory entry can be up to 60 seconds old. A suspension therefore takes effect on reads within a minute. Writes check the workspace's local row, so they stop as soon as that row changes (TEN-07).

A response that leaves something out carries a `degraded` list with the part and reason. Clients never have to guess. Optional parts have a timeout and a circuit breaker, so a slow service does not hold request slots.

## Error policy

The error format belongs to Connectivity (CON-02). These rules apply to every branch (SHR-05):

1. Each error has a stable code, a class and a `retry` value of `never`, `same` or `after`.
2. `same` means the identical request can be sent again. It is used only when the action is safe to repeat.
3. A handler that throws an unknown error returns a general 500 with the number of the request. Details go to the log.
4. Known conflicts are not 500 errors. A version conflict is 409 or 412, and a database deadlock is retried inside the framework first (DAT-07).
5. Missing and forbidden records return the same error.
6. Code never catches an error only to continue silently. It must return `degraded`, or fail.

The framework repeats a failed transaction up to three times with random delay, and then returns `system.busy`. Only one layer retries. If the web layer, driver and client each retried three times, one failure would become 27 attempts.

## Time and language (SHR-08)

The rules are on the Time and language page (DAT-39, DAT-40). In short: moments are stored in UTC, future local times keep their zone, dates are never converted, and locale tags follow BCP 47. Error codes are never translated.

## Testing the guarantees

Fault tests run for both engines (SHR-06). They stop processes at named points: before commit, during commit, after commit, after relay and during a handler. After each run, a checker looks for lost commits, missing jobs, orphaned rows and effects that happened twice. The short set runs on each merge. A long random run happens each night.

## Depends on

- DAT-07, DAT-13: make retries and commit lookup possible.
- DAT-09: defines strong reads after failover.
- BEH-02, BEH-03: supply at-least-once delivery and leases.
- TEN-03, TEN-07: make the control plane a separate failure.
- CON-02: carries the error fields.
- TRU-03: defines key caching.

## Affects

- Behavior and Connectivity: outbox rows stay until their job completes, and keys last 24 hours.
- Tenancy: local workspace state decides writes during an outage.
- Connectivity: responses gain `degraded` and `retry`.
- Operations: health states and the fault test environment.
