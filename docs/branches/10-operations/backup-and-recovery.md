# Backup, restore and disaster recovery

Whole-database recovery belongs to the database's own tools. The framework adds what they cannot do: restore one workspace, reconcile several databases and prove that a restore works (OPS-08, OPS-09).

## Three kinds of backup

| Kind                             | Made by        | Recovers                        | Point in time                  |
| -------------------------------- | -------------- | ------------------------------- | ------------------------------ |
| Physical backup with log archive | Database tools | A whole server                  | Yes                            |
| Workspace export                 | Framework job  | One workspace, on either engine | Only the time of the export    |
| File versions                    | Object storage | Files                           | Yes, within the retention time |

- PostgreSQL point-in-time recovery covers [a whole cluster, not one database](https://www.postgresql.org/docs/current/continuous-archiving.html). It needs a base backup and an unbroken log archive.
- mariadb-backup can select one database, but [importing it is manual, table by table](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/partial-backup-and-restore-with-mariadb-backup). We therefore use full backups on both engines and extract from them.
- MariaDB restores a mariadb-backup copy, then [replays the binary logs up to a stop time](https://mariadb.com/docs/server/server-usage/backup-and-restore/mariadb-backup/point-in-time-recovery-pitr-mariadb-backup). Binary logging must be on beforehand.
- Row-level security can block logical dumps. [PostgreSQL's advice](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) is to turn `row_security` off for the dump, so it fails instead of silently leaving rows out. The backup role can bypass the policies.

The project does not write its own physical backup tool. It provides tested examples for common ones.

## Restore one workspace from a shared database

This is the hard case: an administrator deletes a project at 14:05 and other tenants must not notice.

1. Restore the whole server to a temporary one, at 14:04.
2. Run `restore extract` there. It uses the normal export with the workspace ID.
3. Apply missing migrations if the schema has changed since. The archive carries its schema hash.
4. Import it as a **new workspace** in `read_only` state. Record IDs are unchanged, because keys include `workspace_id`.
5. The administrator compares and chooses: copy chosen records back, or replace the workspace.
6. Replacing swaps the slug and domains to the restored workspace. The damaged one is suspended for 30 days, not deleted.
7. Destroy the temporary server.

Importing beside the original is the default because it destroys nothing. The restored workspace also gets a new event feed, so outside readers reload and do not trust old positions. Outside effects need care: the import marks old outbox rows, timers and webhooks as `restored`, and none run until an administrator approves them. Without this rule, a restore would send old emails again.

Most mistakes should not need this route. Record history and trash (DAT-13) recover single records in seconds. A nightly workspace export recovers a whole small workspace without a temporary server.

Isolated placement follows the same steps, but the archive tools have only one tenant to restore.

## Several databases, several points in time

The control plane and each placement are separate databases, so their backups never match exactly. Each database first replays missing entries from the erasure ledger, which is stored outside it (TRU-08). Then `reconcile` compares them before traffic returns:

| Difference                                        | Action                                             |
| ------------------------------------------------- | -------------------------------------------------- |
| Directory has a workspace that the database lacks | Mark it failed and report it                       |
| Database has a workspace that the directory lacks | Recreate the entry in `suspended` state            |
| Two databases both claim one workspace            | The higher epoch wins. The other becomes read-only |
| A tombstone exists for restored data              | Purge again                                        |
| A record names a missing file                     | Report it. Try the file's older version            |
| Members reference missing identities              | Keep the member, disable sign-in and report it     |

One setting, the **restore window**, controls retention. The default is 35 days. Backups expire after it, and file bytes stay in storage for at least as long after their record is deleted. A restored record then still finds its file. Erasure of personal data is the exception and removes the bytes at once.

The root key and the wrapped workspace keys are backed up separately from the data (TRU-03). Old key versions are kept while any backup needs them. `backup verify` also opens one encrypted value, which proves that the keys match.

## Recovery targets

These are proposals to test. RPO is the most data that can be lost. RTO is the time to get service back.

| Profile           | Setup                                                 | RPO                         | RTO       |
| ----------------- | ----------------------------------------------------- | --------------------------- | --------- |
| Small             | Nightly dump, copied to another location              | 24 hours                    | 4 hours   |
| Standard          | Physical backup, continuous log archive, one replica  | 5 minutes                   | 1 hour    |
| High availability | Synchronous replica or Galera with automatic failover | Near zero for one node loss | 5 minutes |

- PostgreSQL archives a log file only when it is complete, so a quiet server can wait a long time. `archive_timeout` forces it. Its [documentation](https://www.postgresql.org/docs/current/continuous-archiving.html) calls about a minute reasonable, which fits the 5 minute target.
- A replica is not a backup. It copies a wrong delete immediately.
- Losing a whole region is covered by restoring in another region. Active use of two regions is outside version 1.
- The control plane uses the strictest profile in the deployment.

## Proof

An untested backup does not count. `backup verify` restores the newest backup into a temporary database, checks row counts against stored totals, validates a sample of records with the schema and runs the reconcile report. Run it weekly. The status page shows the last success and how long it took, which is the real RTO.

Each release runs a full drill in CI: create data, back up, delete a workspace, restore it, and compare every record.

## Depends on

- TEN-02: IDs in every key let a restored copy sit beside the original.
- TEN-06, TEN-07: states, tombstones and epochs drive reconcile.
- DAT-13: history handles small mistakes without a restore.
- OPS-01: archives from older schemas are migrated forward.
- TRU-03: keys have their own backup.
- DAT-37: the export archive format.

## Affects

- Behavior: outbox rows, timers and webhooks need a `restored` hold.
- Data: files need delayed deletion, and exports need a stable format.
- TRU-08: the erasure ledger is replayed at restore.
- Trust: the restore window sets the real date of final deletion.
- Connectivity: a restored feed starts again, and consumers must reload.
- Identity: members must survive a missing identity.
- Evolution: old archives must stay importable for a stated period.
