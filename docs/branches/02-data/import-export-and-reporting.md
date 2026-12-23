# Import, export and reporting

Imports are batches of ordinary actions, so they pass the same checks as people. Reporting stays small: live totals in the core, stored totals in a plugin, and everything larger in a warehouse.

## Formats

| Format  | Use                                                   | Keeps everything                     |
| ------- | ----------------------------------------------------- | ------------------------------------ |
| Archive | Moves between environments and full workspace exports | Yes, apart from the exclusions below |
| NDJSON  | One collection, for tools                             | Yes, for that collection             |
| CSV     | People and spreadsheets                               | No. Nested content becomes JSON text |

An archive contains `manifest.json`, one NDJSON file per collection, a files folder and checksums. The manifest names the format version, schema hash, source environment, workspace, and the change-log positions at the start and end. Fields are written by stable ID and by name (DAT-05). Imports match on the ID, so a renamed field still lands correctly. Each framework major reads the current and previous archive format.

CSV cells that a spreadsheet would treat as a formula are escaped. The export says so, because it changes the text. A raw option exists for tools.

## Import stages

1. **Read.** Parse the upload in a worker with limits on size, rows and depth. File paths in an archive are never trusted.
2. **Map.** Match columns to fields. Unknown columns are an error until they are mapped or ignored (CON-03).
3. **Check.** Validate every row, access rule and reference. Nothing is saved.
4. **Apply.** Write in batches of 100 records.
5. **Report.** List each row as created, updated, skipped or failed, with the standard error code.

The check stores a hash of the source, mapping and schema. Apply refuses to run if any of them changed. The check cannot promise success, since other people may edit records in between. Apply therefore checks again.

## Identity

An import states how it finds existing records:

- **Record ID:** for archives. IDs are preserved. An ID that is no UUID of version 7 is refused ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)).
- **External ID:** a source name plus the ID in that system (DAT-17).
- **Unique field:** such as an email address. Two matches is an error, never a guess.

Modes are `create`, `update` and `upsert`. A missing row never means delete. A repeated create with the same ID and content counts as done for whoever created the record and may still read it. Everybody else gets `data.conflict` ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)). Append-only collections accept `create` only.

Records that refer to each other are written in two passes: first without optional links, then with them. A loop of required links is refused at the check stage.

## Partial failure

An import is not one transaction. A failed batch is retried row by row, so one bad row does not stop 99 good ones. Each row has a saved result under the import ID and row number, so a restart continues without duplicates. The import pauses when more than 100 rows and 5% have failed.

There is no automatic undo. The report can start a separate cleanup that deletes only records this import created and nobody changed since.

Imports always write history, update search and run hooks inside the transaction, including `onChange`. By default they do not start automation rules or send notifications, which can be turned on. History records the choice, and `import` as the cause.

## Moving content between environments

A package holds chosen records and, on request, what they refer to. For each record the target keeps the source environment and a hash of the content last received. This gives three cases:

| Target since the last move | Result                                      |
| -------------------------- | ------------------------------------------- |
| Unchanged                  | Update it                                   |
| Changed                    | Conflict: stop (default), skip or overwrite |
| Deleted                    | Conflict: never recreated silently          |

The hash is needed because version numbers count local edits and mean nothing elsewhere. Overwriting still names the target's current version (DAT-06). The target schema must contain every field ID in the package. Content moves never carry schema changes.

Members do not exist in other environments. The importer maps them by a chosen rule or uses a named placeholder.

## Workspace export

It includes records, files, field definitions made at runtime, roles and settings. It also covers data kept from removed plugins. It leaves out secrets, keys, sessions, tokens and sign-in data, and the manifest lists each omission. Change history is optional and arrives read-only. Every export is a security event (TRU-06).

A recovery archive adds pending jobs, timers and webhooks. They arrive held until an administrator approves them (OPS-08).

An ordinary export runs while people work, so collections can reflect slightly different moments. A move between databases needs an exact copy. It makes the workspace read-only first (TEN-10).

## Reporting

| Need                           | Answer                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| Live totals                    | `aggregate` in the query format: count, sum, average, minimum, maximum                            |
| Repeated or slow totals        | Rollups in the reporting plugin. A total stored on one parent record is a computed field (DAT-26) |
| History and joins across years | Export to a warehouse                                                                             |

The limits and rules for `aggregate` are part of the query document (DAT-20). It uses the same filters and access conditions as a list. Averages are rounded to a declared scale, so both engines agree.

A rollup is declared with a source, group fields and a time bucket. Changes mark buckets as needing work, and a job recalculates each whole bucket. Adding differences instead would count twice if a job repeated. Each result carries its calculation time.

Rollups lose record-level detail, so they can leak. A caller may read one only if their access condition uses nothing but its group fields. Others get a live query within the limits or a clear refusal.

Reports use `eventual` reads and a separate connection pool, on a replica if there is one (DAT-09).

A warehouse receives a first export and then changes from the commit record (DAT-13), in NDJSON. Parquet and vendor connectors are plugins. Deletions and erasures are sent as well. The feed carries the lasting envelope, and values only while their payload exists.

**Out of scope:** a report designer, SQL from users, joins between workspaces for tenants, and analytical storage inside the framework. Operators can compare workspaces through control-plane usage figures only.

## Depends on

- BEH-01, BEH-03: imports are action batches run by the job system.
- DAT-05, DAT-06, DAT-08, DAT-17: field IDs, versions, record IDs and external IDs.
- DAT-20: live totals.
- DAT-09, DAT-13: replica reads and the change feed.
- DAT-30: files in archives.
- AUT-02: exports and totals show only what the caller can read.
- DAT-39: time buckets.

## Affects

- TEN-10, OPS-08: moves and restores use this archive.
- BEH-05: automation must recognize import as a cause.
- EXP: mapping, check and result screens.
- TRU: exports are audited, and erasure reaches the warehouse.
- OPS: rollback and environment promotion.
