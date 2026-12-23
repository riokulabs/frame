# Fleet migrations and upgrades

Every schema change is classified by its cost on each engine before it runs, and a step that would be slower than planned fails instead of blocking traffic (OPS-11). Planned: the fleet can hold two schema versions at once, so one failed database does not stop a release (OPS-10). Tested minimum versions are PostgreSQL 16 and MariaDB 11.8, with 12.3 recommended for new installations (EVO-09).

## Cost classes

The compiler turns each schema change into steps and gives each step a class.

| Class   | PostgreSQL                                                                                    | MariaDB                                                               | Runs                                     |
| ------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------- |
| Instant | Add a nullable column or one with a constant default. Add an unvalidated check or foreign key | Add or drop a column. Change a default. Extend text within its limits | Automatically                            |
| Online  | Build an index concurrently. Validate a constraint                                            | Build an index without a copy                                         | Automatically, one at a time per server  |
| Rewrite | Most type changes. Add a column with a changing default                                       | Type changes. Change the primary key                                  | Never directly. Uses expand and contract |

- PostgreSQL stores [a constant default without rewriting the table](https://www.postgresql.org/docs/current/sql-altertable.html). A volatile default does rewrite it.
- MariaDB steps name their algorithm. [An unsupported `INSTANT` request returns an error](https://mariadb.com/docs/server/server-usage/storage-engines/innodb/innodb-online-ddl/innodb-online-ddl-operations-with-the-instant-alter-algorithm), so a wrong classification cannot turn into a table copy.
- A required field on PostgreSQL is added as an unvalidated check, then validated. `SET NOT NULL` can then [skip its scan](https://www.postgresql.org/docs/current/sql-altertable.html).
- On PostgreSQL even an instant step needs a strong lock. While it waits, other queries queue behind it. So each step gives up after a short wait and tries again later. [RFC 19](../../rfcs/0019-running-a-migration.md) has the numbers (rules 24 and 25).
- A failed concurrent build [leaves an invalid index](https://www.postgresql.org/docs/current/sql-createindex.html). The runner drops it before it retries. Partitioned tables do not support concurrent builds, so each partition gets its index first.

A field rename must not rename the column, because the previous release still uses the old name during a rolling deploy. Stable field IDs (DAT-05) let the compiled model map a new name to the same column.

## Changing a column's type

This is planned. [S-023](../../specs/S-023-plan-a-migration.md) refuses a change of type for now.

1. **Expand:** add the new column.
2. **Write both:** the new release writes both columns and reads the old one.
3. **Backfill:** a job converts old rows in batches of 1,000, with a checkpoint. It shows progress, can be paused, and pauses itself when replica delay passes 10 seconds. Rows that cannot convert are listed with their ID and reason.
4. **Check:** compare both columns. The switch is blocked while failed rows remain.
5. **Switch:** the next release reads the new column.
6. **Contract:** a later release drops the old column.

The plan is generated. A developer supplies only the conversion and what to do with bad values.

## Galera

The default method, TOI, [blocks writes on the whole cluster and rolls back open transactions](https://mariadb.com/docs/galera-cluster/galera-management/general-operations/performing-schema-upgrades-in-galera-cluster.md) with a deadlock error. Our retryable transactions absorb that error (DAT-07), but not a long pause.

| Step                                  | Method                                             |
| ------------------------------------- | -------------------------------------------------- |
| Instant steps, new tables             | TOI                                                |
| Index on a table under 1 million rows | TOI, in a quiet period                             |
| Larger index                          | RSU: one node at a time, outside the load balancer |
| Type change                           | Expand and contract, never a direct change         |

The third method, NBO, blocks only one table, but the same page limits it to MariaDB Enterprise Server. We do not depend on it. RSU needs control of the load balancer, so the runner prints the steps and checks each node, and the operator moves the traffic.

The 1 million row limit is a guess until it is tested. Until then, a new index on a table that has records fails on Galera with `migration.too_slow` ([S-027](../../specs/S-027-run-a-migration.md)).

## Many databases

Migrating in waves is planned.

1. **Plan.** Read the placement map, group databases by server and show the number of steps and rows.
2. **Canary.** Migrate one chosen workspace database or a copy, then run checks.
3. **Waves.** 1%, 10%, then the rest. The default is 10 databases at once and 2 per server.
4. **Pause.** Stop after any canary failure, or after 3 failures in a wave. Databases that are done stay done.
5. **Resume.** The journal continues from the failed step.

At 5 seconds each, 1,000 databases take about 8 minutes at this rate. Backfills are separate jobs and do not hold up the release.

Today a new release serves no database that was not expanded for it. If that is the database of an isolated workspace, only this workspace has to wait ([S-027.2](../../specs/S-027-run-a-migration.md)). Planned: a database that is one version behind still works, and one further behind returns 503 for its own workspaces only.

**Contract steps wait for proof.** They run only when every database has the expanded schema, every backfill is complete, no stored job uses a removed action version, and no live process reports an older release. Processes write a heartbeat with their version. The minimum wait is also 24 hours, so a release can still be rolled back.

## Upgrade order

1. Run `upgrade check`. It reports plugin mismatches, removed features, slow steps and disk needed. For a large upgrade, rehearse on a restored copy.
2. Confirm a recent verified backup.
3. Run `migrate expand`. Copy the new admin files to a protected storage prefix, and keep the old ones for 7 days so open browser tabs still work.
4. Replace workers, then web processes, a few at a time.
5. Watch errors and job delay.
6. Run `migrate contract` later, or with the next release.

- Workers go first, so they can read jobs from both versions. A new web process may otherwise create a job that an old worker cannot read. Job types also carry a version, and a worker leaves unknown versions in the queue.
- Rolling back means running the old image. Expanded schema stays in place. After a contract step, going back means restoring a backup. There is no automatic down migration, because reversing a change can lose data.
- Upgrades cannot skip a major version, and pass through its bridge release (EVO-04). `upgrade check` names the required steps.
- Plugins ship schema and data upgrades, not migration files. The application generates one migration history from all of them (FND-14). Files are named with UTC time and a slug, and record the hash of the schema they start from. One unfinished migration is finished before merge (S-023.2, DEV-06).

## Depends on

- OPS-01, DAT-02: journaled steps and our own runner.
- DAT-04, DAT-05: the compiled model and stable IDs create the plan.
- DAT-07, DAT-15: retries and the supported Galera topology.
- TEN-08: the placement map lists the databases.
- FND-14, DAT-27, DEV-06: one generated history of schema changes.
- BEH-08, EVO-04: versioned jobs and bridge releases.

## Affects

- Behavior: a worker must leave unknown job versions in the queue.
- Evolution: the support window is one schema version back.
- Foundation: plugins declare schema changes and never run them.
- Trust: a contract step deletes data, so it needs approval and an audit entry.
