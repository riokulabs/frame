# Running the system

The same image runs on one small server, a few containers or Kubernetes. Only the number of processes and the drivers change (OPS-03). All sizes here are starting points for the load test, not measurements.

## Deployment shapes

| Shape    | Processes                                    | Database                    | Files         | Suits               |
| -------- | -------------------------------------------- | --------------------------- | ------------- | ------------------- |
| Small    | One process with `web` and `worker` together | One server                  | Local disk    | One team, trials    |
| Standard | 2 or more web, 2 or more worker              | Primary with a replica      | S3-compatible | Most production use |
| Large    | Web and worker scale separately              | Several placements, poolers | S3-compatible | Many tenants        |

- Local disk works only when web and worker see the same directory. Several machines need S3-compatible storage or a shared volume. Processes compare a storage ID at start (DAT-30).
- `migrate` is always a separate command, even in the small shape.
- Small needs about 1 CPU core and 1 GB of memory for the application, plus the database. Slow or CPU-heavy jobs can delay web requests here, so moving to two processes is the first upgrade.
- The project publishes a Compose file and a Helm chart. Both are tested in CI. They contain no settings that the plain command line lacks. Both block internal network ranges for outgoing traffic, except listed services, because plugins could bypass the outbound client (CON-11).
- Configuration comes from environment variables and mounted files. The process checks all of it at start and reports every error at once.

## Health

[S-055.2](../../specs/S-055-replace-a-server-while-people-work.md) and [S-057.2](../../specs/S-057-see-how-a-running-app-is-doing.md) decide what a server answers, and to whom.

| Endpoint | Answers                           | Checks                                                                                                           |
| -------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| /livez   | Should this process be restarted? | The event loop responds. Nothing external                                                                        |
| /readyz  | Should it get traffic?            | Startup finished, not shutting down, event loop delay below 500 ms                                               |
| /statusz | What is wrong?                    | Databases, queue delay, oldest open transaction, storage, versions and schema hash. Requires a system permission |

Startup waits until the process has a directory, or its snapshot, and at least one compatible database. After that, a database failure does not change readiness. If it did, one outage would remove every replica at once and hide the useful error. Requests to the failed database return 503, and other placements keep working ([S-052](../../specs/S-052-when-a-database-server-fails.md)).

## Shutdown

[S-055](../../specs/S-055-replace-a-server-while-people-work.md) decides what people notice of it.

On `SIGTERM`:

1. `/readyz` starts to fail. The process keeps serving for 5 seconds while load balancers notice.
2. It closes long streams, then stops accepting connections. Clients reconnect after a random delay of up to 5 seconds and resume from their last position (CON-12).
3. Running requests get up to 25 seconds.
4. Workers stop claiming at once. Running jobs get the same 25 seconds, then release their lease for another worker.
5. Telemetry is sent, pools close and the process exits.

The total is at most 40 seconds, so set the platform's stop limit to 60. Proxies need an idle timeout longer than the stream's keep-alive message. A killed process is also safe: leases expire and handlers can repeat (BEH-03).

## Sizing

- **Web:** one Node.js process per CPU core. Add processes when event loop delay passes 50 ms or CPU passes 60%.
- **Database connections:** requests per second multiplied by database seconds per request. At 200 requests per second and 20 ms each, about 4 connections are busy. Allow three times that for bursts.
- **Workers:** 10 concurrent I/O jobs per process. CPU-heavy work such as image processing runs outside the main thread, one job per core. Busy installations can move the job store, but not the outbox, to its own database.
- **Scale workers on the age of the oldest waiting job**, not on queue length. The target is under 5 seconds for normal work.
- **Growth order:** more web processes, a pooler, read replicas, a larger primary, then more placements.

## Sweeping many databases

Each data database has its own outbox, and a sweep recovers lost wake-ups. Checking hundreds of idle databases every few seconds would hold their connections open. The schedule therefore follows activity (OPS-12):

- Databases with a write in the last 10 minutes: every 5 seconds.
- Others: every 5 minutes.
- Workers divide the databases through leases, so each is swept once.

The cost is that a lost wake-up in a quiet database can delay a job by 5 minutes. Timers set further ahead are found in time, because each sweep reads everything due in the next 10 minutes. After a write, the process marks the database as active. If it crashes first, the 5 minute sweep is the limit.

## Scheduled and maintenance work

A schedule fires once per due time. A unique key of schedule and due time blocks duplicates, even when two schedulers overlap. After downtime, a schedule either runs once or skips, as its definition says. Schedules use named time zones.

| Maintenance job                             | Default                                      |
| ------------------------------------------- | -------------------------------------------- |
| Remove finished jobs and their outbox rows  | 7 days after the job completes, never before |
| Remove failed jobs                          | After 30 days                                |
| Remove expired sessions and leases          | Hourly                                       |
| Remove unattached uploads                   | After 24 hours                               |
| Create commit-row partitions                | 3 months ahead, checked daily                |
| Apply retention to history and trash        | Nightly                                      |
| Compare storage with file records           | Weekly, report only                          |
| Recount usage                               | Nightly                                      |
| Compare directory with local rows           | Hourly                                       |
| Check for invalid indexes and unused fields | Weekly, report only                          |

Deletes run in batches of 1,000 and pause when replicas fall behind. The framework does not tune the database's own vacuum or purge. The status page warns when it falls behind.

## Load-test plan

One published dataset is used on PostgreSQL, MariaDB and a three-node Galera cluster: 1,000 workspaces, 10 million records, and activity where a few workspaces produce most of the traffic.

| Test                                                | Pass mark                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------- |
| Steady mix: 80% list and read, 15% write, 5% search | p95 under 150 ms for reads, 300 ms for writes                               |
| Noisy neighbor: one workspace at 10 times its limit | Others' p95 rises by less than 50%                                          |
| Rolling deploy under load                           | No failed requests, no lost jobs                                            |
| Loss of the primary database                        | Recovery without restart, no accepted write lost beyond the replication gap |
| Control plane stopped for 30 minutes                | Local users keep working throughout, shared sessions for 15 minutes         |
| 24-hour soak                                        | Memory growth under 10% after the first hour                                |

Fault tests use the same environments (SHR-06). A small version of the load test runs on every merge and follows the comparison rules in SHR-07. The full version runs before each release.

## Depends on

- FND-02: one image with separate roles.
- BEH-03: leases and at-least-once jobs make shutdown safe.
- OPS-02: small deployments need only SQL and file storage.
- TEN-07, TEN-13: the directory snapshot and pool limits.

## Affects

- FND-11: startup and shutdown steps fit these limits.
- Behavior: job claims need release on shutdown, fair selection and oldest-job age.
- Connectivity: streams need a reconnect signal and a resume point.
- Experience: the status page is a system workspace screen.
- Developer experience: Compose is also the local setup.
