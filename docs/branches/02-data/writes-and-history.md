# Writes and history

Every change passes through one fixed sequence and ends in one commit record, so checks, history and events agree. It is the data part of steps 6 to 10 of the action pipeline (BEH-06). [S-049](../../specs/S-049-save-a-record-and-know-its-history.md) decides what callers see, and which error comes first.

## The write sequence

| Step                | What happens                                                                                                                         | On failure                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 1. Begin            | Open a retryable transaction at READ COMMITTED, carrying the workspace setting (DAT-07)                                              |                                        |
| 2. Load             | Resolve merged IDs, then lock records and guard rows in ID order                                                                     | `data.not_found`                       |
| 3. Authorize before | Test row and field rules on the current record                                                                                       | `data.not_found` or `access.denied`    |
| 4. Check mode       | Test the version, and refuse locked, append-only or source-owned data                                                                | `data.version_conflict`, `data.locked` |
| 5. Apply            | Set, unset, add, remove, increment, move and block operations, then record transforms in declared order, then stored computed fields | `input.invalid`                        |
| 6. Validate         | Check the whole resulting record, references and state guards                                                                        | `input.invalid`                        |
| 7. Authorize after  | Test the rules on the result, so nobody can move a record out of their own reach                                                     | `access.denied`                        |
| 8. Write            | Rows, links, index rows, unique claims and allocations, only where changed                                                           | `data.conflict`                        |
| 9. React            | Run inside hooks and `onChange`; anything they write takes steps 2 to 8                                                              | Roll back                              |
| 10. Record          | Commit envelope, payload, revision and outbox rows                                                                                   |                                        |
| 11. Commit          | Repeat from step 1 on a deadlock or serialization error, at most 3 times                                                             | `system.busy`                          |

A create has no step 3. Record transforms may only set fields on the record being saved, and they run before validation, so no plugin can store an invalid record. `onChange` also sees bulk work and imports. Reads use a transaction with the workspace setting too.

Both engines are set to READ COMMITTED because their defaults differ: [PostgreSQL](https://www.postgresql.org/docs/current/transaction-iso.html) uses it already, while our MariaDB server started at REPEATABLE READ. Safety comes from version checks and locks.

The defaults are 500 changed records and 5 seconds per transaction, and 3 repeats. They can be adjusted in the limits catalog (SHR-02). More fails with `data.too_many_records`. Changing many records in one go is described in [S-063](../../specs/S-063-change-many-records-in-one-go.md).

## Two version numbers

A counter or tag change skips the version check but still raises `version` (DAT-06). Someone editing the record would then get a false conflict, so each record has two numbers (DAT-19):

- `version` rises on every change. HTTP `If-Match` compares it exactly, and caches use it.
- `edit_version` is the `version` at the last change to a replaceable value. It is used only when a caller sends `expectedEditVersion`.

A replacing write must send one of the two, or it fails with `data.version_required`. With `expectedEditVersion`, it succeeds if no replaceable value has changed since.

Planned for simple fields, and not in S-049: with `onStale: "merge"`, the core accepts the write if commit records show that nobody else changed the same fields. If those records have expired, it refuses.

Blocks and rich text change through ordered operations: `set`, `unset`, `insert`, `move` and `remove` (DAT-28). Each names a block ID, never a position number or a merge patch. Removing a block removes its children. A missing ID returns `data.block_gone`. Up to 200 operations apply together or not at all. If somebody else saved the page in the meantime, the change is refused, and the error names the block that changed. Nothing is joined without the person ([S-064.2](../../specs/S-064-put-a-page-together.md)).

The update must set `edit_version` first. The result then does not depend on whether an engine uses old or new values in later assignments of the same statement.

## Allocation, append-only and owned data

- **Allocation.** For a period, quantity or value, the action first updates one guard row for the resource, then checks current rows, then writes (UCS-02). Expired holds are ignored even if their timer is late. A conflict never says who holds the slot.
- **Append-only.** The data package refuses updates, deletes, restores and merges for every caller, including imports and plugins (UCS-03). Such collections cannot use layers or counters. A correction is a new record that names the old one. Erasure is a separate audited operation. One exception: deleting a parent takes such records to the trash with it, and restoring it brings them back, if their relation says cascade (DAT-47).
- **Source-owned.** A record or field can name the connection that owns it. Local edits are refused with `data.owned_by_source`. Fields that declare `origin` store who set them last.
- **Archived and locked.** A state can set these flags (BEH-04). Lists skip archived records unless asked. A lock refuses every write to the record itself, except transitions that leave the lock. A link in it can still be emptied when its target is deleted, and come back when that is restored (S-049.1). It does not refuse writes to other records that point to it, so what a plugin has to write later stays in its own collection (DAT-46).
- **Lock first, then insert.** An action that changes a record and also adds one that points to it locks the first before it adds the second. Otherwise two such actions block each other.

## Computed fields

| Kind          | Calculated                                       | Can filter and sort |
| ------------- | ------------------------------------------------ | ------------------- |
| Virtual       | When read, from fields of the same record        | No                  |
| Stored        | In step 5, by a pure function of the same record | Yes                 |
| Live rollup   | When read, as a subquery over a relation         | Yes, at a cost      |
| Stored rollup | By a job that follows commit records             | Yes, slightly late  |
| Counter       | By an atomic increment                           | Yes                 |

A stored rollup is not updated in the child's transaction, because every child would then lock the same parent (DAT-26). A nightly recount repairs differences.

## Commit records

One action produces one commit. It names the parts that changed something: the action itself, the actions that it called, and hooks. Each run of changes to a record by one part adds two rows (DAT-24):

- The **envelope** lasts: time, member, action, cause, each part with who it ran as, record, version, changed field IDs, each with a salted hash of its values.
- The **payload** can be removed: old and new values by field ID, each with its salt. So the values of one field can go, and the others keep their proof.

Erasing a payload leaves the envelope and its audit seal valid. Secrets appear only as "changed". A value over 8 KB is kept once in a row of its own, at most 100 for each field of a record. Append-only records have no payload, since the record is its own evidence.

The size depends on the change, so measure it before you plan storage.

| Data                 | Default retention                            |
| -------------------- | -------------------------------------------- |
| Commit envelope      | 400 days                                     |
| Commit payload       | 90 days                                      |
| Restorable revisions | 90 days or 100 per record, whichever is less |
| Trash                | 30 days                                      |

The rows are not split by month, because the app's account may not change tables (RFC 19). A job removes old ones in small steps. These tables have no foreign keys.

Order within a record follows `version`. Order across a workspace comes from the feed position, assigned after commit (CON-09).

## Trash, merge and external IDs

**Delete** saves a full revision, removes the live rows and marks the registry entry as trashed. Queries then need no hidden filter, and unique values become free. Restore runs the normal write sequence and fails with `data.conflict` if a unique value is taken. Emptying the trash or erasing personal data also removes the revisions.

**Merge** keeps one record and turns the other into an alias ([S-068](../../specs/S-068-one-record-under-several-names.md)). It is off unless the collection allows it, and needs a right of its own. Links move in batches. Aliases always point to the final record. Reads and writes through the old ID reach the survivor and are authorized against it. There is no automatic undo, but the old revision is kept.

**External IDs** are what S-068 calls outside IDs ([S-068.5](../../specs/S-068-one-record-under-several-names.md)). They are stored once per workspace, source, type and value, with a unique key. They move with a merge. The ID of a deleted record stays taken, so a sync does not create the record again.

## Depends on

- DAT-06, DAT-07: versions and retryable transactions.
- DAT-13: the single commit record.
- BEH-01, BEH-02: actions are the only callers; outbox rows are written in step 10.
- UCS-02, UCS-03: allocation and append-only rules.
- AUT-01, AUT-02: compiled rules for steps 3 and 7.
- SHR-02: the limits catalog owns every number.

## Affects

- TRU-02, TRU-08: audit reads envelopes; erasure removes payloads.
- BEH-05: rules receive diffs, cause and depth.
- CON-02: needs codes for stale, conflict, busy and merged records.
- OPS-01: retention and recounts are scheduled work.
