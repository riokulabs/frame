# Workspace lifecycle and moves

A workspace has seven states, and the database that holds its data has the final say on whether a write is allowed (TEN-06, TEN-07). This closes the gap where a web process with old information writes to a workspace that has just been frozen or moved.

## States

| State             | Reads                         | Writes | Jobs and timers        | Leaves by                        |
| ----------------- | ----------------------------- | ------ | ---------------------- | -------------------------------- |
| provisioning      | No                            | No     | Setup only             | Setup finishes                   |
| active            | Yes                           | Yes    | Run                    | Any lifecycle action             |
| read\_only        | Yes                           | No     | Reads and exports only | Unfreeze, suspend or delete      |
| suspended         | No                            | No     | Held, not lost         | Resume or delete                 |
| deletion\_pending | No, except export by an owner | No     | Held                   | Cancel, or the grace period ends |
| purging           | No                            | No     | Purge only             | Purge finishes                   |
| purged            | No                            | No     | None                   | Final                            |

- Export, move and restore are operations, not states. Each has its own job record with progress and errors.
- `read_only` stores a reason: `move`, `billing`, `operator` or `legal`. Clearing one reason does not clear another.
- A refused write returns a typed error with the state, the reason and whether a retry can help. A move is retryable. A suspension is not.
- Held timers do not all fire at once on resume. Overdue timers run through the normal job limits, and each one records its original due time.

## The local row

The control plane directory says where a workspace lives. Each data database also holds one row per workspace with its state, its reasons and an `epoch`, a number that rises with every state or placement change.

1. A write transaction reads this row first. It fails if the state forbids writes or the epoch differs from the one the process used for routing.
2. The read takes no lock, so busy workspaces do not queue on one row.
3. To freeze a workspace, the operation commits the new row, then waits for every transaction that began earlier to end. It checks the engine's transaction list and does not guess a delay.
4. A transaction still open after 60 seconds is terminated and recorded.

A transaction that starts after the freeze sees the new row. A transaction that started before it is waited for. No write can fall between the two.

## Create

[S-028](../../specs/S-028-place-workspaces.md) decides what creating needs: a first owner who does not run the platform, and for an isolated workspace a file storage of its own.

Today, creating has five steps that can be repeated: a row in the directory, the database if isolated, its migrations, the local row, and `active` ([RFC 35](../../rfcs/0035-workspaces.md)). If it stops halfway, the next call with the same name goes on.

Planned: creation is a job with more steps: reserve the slug and ID, choose a placement in the workspace's region, create the database if isolated, check its schema version, write the local row, record the active plugins, run their setup, add the first member, set `active`. A failure leaves `provisioning` with the failed step. Retry continues from there. An abandoned attempt is removed after 24 hours. In shared placement, creation only adds rows, so tests can create a workspace each.

## Move between databases

Version 1 moves are read-only while the final copy runs (TEN-10).

1. **Check.** Source and target must have the same schema version, enough space and a tested connection.
2. **Freeze.** Set `read_only` with reason `move`, raise the epoch and wait for old transactions.
3. **Drain.** Let running jobs finish or give back their leases. The outbox, pending jobs, timers and the event feed with its positions move with the data.
4. **Copy.** Include the tables of a workspace-local user system. Read in key order in bounded batches. Record a checkpoint after each batch.
5. **Verify.** Compare row counts and a checksum per collection. Confirm that the last commit record (DAT-13) has not changed since the freeze.
6. **Switch.** Write the target row with the new epoch, still read-only. Update the directory. Mark the source row `moved`.
7. **Wait.** Hold for 65 seconds: the maximum directory age plus the 5 second local row cache. Old and new copies are identical, so late readers still see correct data.
8. **Open.** Allow writes on the target.
9. **Clean up.** Keep the source for 7 days, then purge it.

Before step 8, rollback means pointing the directory back at the source. After step 8, rollback is a new move in the other direction, because the target may have new writes.

Encrypted values are copied unchanged, because the workspace key stays the same (TRU-03). Files do not move. Storage paths start with the workspace ID, not the database name. A move that also changes the storage region is a separate operation.

A live move, which copies first and then replays commit records, comes after version 1. Steps 5 to 9 stay the same, so the later version only shortens the freeze.

## Export

An export is a portable archive with a manifest, the schema hash, one line-delimited JSON file per collection, and files or file references. The transfer page defines the format (DAT-37). An exact export freezes the workspace first. Without a freeze, records changed during the export may be newer than others. The export format is also the unit for restoring one workspace (OPS-08).

Record IDs can stay the same when an archive is imported as a second workspace, because every key also contains `workspace_id` (TEN-02). A record ID is unique only together with its workspace.

## Delete

- The default grace period is 30 days. An operator can set 0 to 365 days.
- A legal hold blocks purge but not suspension.
- Shared placement deletes in batches of 1,000 rows, children first. Isolated placement drops the database after a final check of its name and local row.
- Purge also covers files, search indexes, caches, sessions and queued jobs. Each plugin with outside data registers a purge step. Purge is not complete until every step succeeds.
- The control plane keeps a tombstone with the ID, dates and purge results, but no tenant content.
- Existing backups still contain the data until they expire. Tombstones are applied again after any restore, together with the erasure ledger (TRU-08), so deleted data does not return.

## Depends on

- TEN-01, TEN-02: the workspace is the boundary, and its ID is in every key.
- TEN-03: the directory and tombstones live in the control plane.
- DAT-07: a refused or interrupted transaction can be retried safely.
- DAT-13: commit records prove that nothing changed after the freeze.
- BEH-03, BEH-13: lifecycle operations are resumable jobs, and timers can be held.
- FND-15: activation is recorded for each workspace.

## Affects

- OPS-08: backup and restore reuse export, import and tombstones.
- Behavior: jobs and timers must support being held for one workspace.
- Trust: legal hold, audit of lifecycle actions and proof of deletion.
- Foundation: plugins need setup, export and purge steps.
- Connectivity: every edge must map lifecycle errors to its own error format.
