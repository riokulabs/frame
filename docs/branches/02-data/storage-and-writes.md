# Storage and writes

The data layer promises the same behavior on both engines, not the same SQL. Rules needed for Galera apply everywhere, so there is one write path to test.

## Rules for every write

| Problem                                                                                                                                          | Rule                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read-then-write code can [lose updates on Galera](https://mariadb.com/docs/galera-cluster/reference/mariadb-galera-cluster-known-limitations.md) | Every record has a `version` that always increases. Writes that replace values must name the version they expect, or an edit version that ignores counters and tags |
| Busy records would conflict needlessly                                                                                                           | Adding a tag or changing a counter is its own operation and needs no expected version                                                                               |
| Leaving a field out could delete it by accident                                                                                                  | Removal is always explicit                                                                                                                                          |
| Galera conflicts appear as deadlock errors, including at commit                                                                                  | Transactions are closures that can be retried, with no external side effects                                                                                        |
| Another node may not show a recent commit                                                                                                        | Reads declare `eventual` or `strong` consistency                                                                                                                    |
| Generated IDs have gaps, and deletes need a primary key                                                                                          | The application generates UUIDv7 IDs, and every table has a primary key                                                                                             |
| `GET_LOCK` is unsupported on Galera                                                                                                              | Exclusive work uses a lease table with expiry and fencing tokens                                                                                                    |
| Large write sets are held in memory                                                                                                              | Bulk operations run in bounded batches                                                                                                                              |

On Galera, a `strong` read sets `wsrep_sync_wait`. With PostgreSQL replicas, it goes to the primary.

## Engine differences the core must hide

| Feature                                   | PostgreSQL                                          | MariaDB                                                                       |
| ----------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------- |
| DDL                                       | Mostly transactional                                | Not transactional, so steps are journaled and resumable                       |
| Conditional uniqueness, plain collections | Partial unique index                                | Unique index on a generated nullable column                                   |
| JSON                                      | `jsonb`                                             | Text with a validity check. Both engines use typed index tables for filtering |
| Tenant backstop                           | Row-level security                                  | None, so composite keys and `data` carry it                                   |
| Text comparison                           | Binary collation, with a folded copy to ignore case | The same, with a collation that keeps trailing spaces                         |
| Reserved words                            | Its own list                                        | A different list, including “key”. Every name is quoted on both (DAT-45)      |

Collections with drafts or locales enforce uniqueness through a claims table instead, because layers of one document may share a value. The core does not depend on `UPDATE ... RETURNING`, which not every supported MariaDB version has. Engine-specific features sit behind capability flags. Raw SQL is available to plugins only as an explicit, engine-specific escape hatch.

## Supported topologies

| Topology                             | Version 1 status                                   |
| ------------------------------------ | -------------------------------------------------- |
| Single node, either engine           | Supported                                          |
| Primary with replicas, either engine | Supported, with read routing                       |
| Galera, one writer at a time         | Supported                                          |
| Galera, several writers              | Experimental until it passes fault-injection tests |

Galera scales reads but not writes, because every node applies every write. Write-heavy deployments shard by workspace. CI runs one conformance suite against PostgreSQL, MariaDB and a three-node Galera cluster.
