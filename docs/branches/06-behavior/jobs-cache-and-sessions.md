# Jobs, cache and sessions

The contracts are built in and the drivers are plugins. A default installation needs only a SQL database and file storage.

| Contract        | Default driver               | Optional drivers        |
| --------------- | ---------------------------- | ----------------------- |
| `core.cache`    | In-process, short lifetime   | Valkey or Redis         |
| `core.sessions` | SQL                          | Valkey or Redis         |
| `core.jobs`     | SQL                          | BullMQ or another queue |
| `core.files`    | Local disk, single node only | S3-compatible storage   |

## Jobs

1. An action writes its job to an outbox table in the same transaction as its data.
2. A relay moves outbox entries to the configured job driver, using the outbox ID to remove duplicates. The outbox row stays until the job completes and is removed after 7 days.
3. A worker claims the job and commits that claim before running it.
4. The worker renews its lease while running. If it dies, the lease expires and another worker retries.

Delivery is at least once, so handlers must be idempotent. Each workspace database has its own outbox. The relay gets a wake-up signal after commit and also sweeps by activity: every 5 seconds for recently active databases and every 5 minutes for others. A lost signal only causes a delay.

The SQL driver claims work with `SKIP LOCKED`. On Galera we do not rely on those locks across nodes, so all workers for a queue should use the same node. A cluster test must confirm the behavior. The job tables can also live in a separate database to keep their write load away from application data.

Timers, bulk operations and outgoing deliveries all run on this system. Bulk operations report a result for each item ([S-063](../../specs/S-063-change-many-records-in-one-go.md)).

## Cache

Each read reports which records and lists it depended on. Caches use this to clear only what changed. In-process caches can be briefly stale across replicas, and permission decisions are never cached without checking a policy version. Startup warns if several replicas are configured with local disk storage.

## Presence

Presence shows who is viewing or editing a record. It is temporary, is never written to the main database, and is expected to be a plugin. With several replicas it needs Valkey or another shared driver.
