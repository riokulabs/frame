# Layers, publishing and schema change

A layered read chooses one row per document inside SQL, so filters, permissions, sorting, paging and counts all act on what the reader actually sees. This page refines Drafts, locales and releases (DAT-12).

## Two tables per layered collection

| Table     | Holds                                      | Key                     |
| --------- | ------------------------------------------ | ----------------------- |
| Shared    | Fields that are the same in every language | document, layer         |
| Localized | Fields that differ by language             | document, layer, locale |

One row per document, locale and variant would copy shared fields into every locale row, where they can drift. Storing them once fixes this (DAT-22). A collection without languages has only the shared table.

Layers resolve within a locale first. A missing translation then falls back as a whole row, through at most three more locales (DAT-40). The response names the locale used. Filters and sorting use the row the reader sees.

## How a read resolves

1. The caller names a stack, such as `[release-42, draft, published]`. A layer the caller may not read is an error.
2. Layer rules apply first. "Read only my own drafts" removes other people's drafts, so the published row shows instead.
3. The highest remaining row per document wins. A deletion marker wins too, and hides the document.
4. Filters and record permissions test the winner only. A draft that fails the filter does not fall back to published.
5. Sorting, paging and counting use the winners.

SQL uses `NOT EXISTS (a higher layer for this document)`. In early tests this was far faster than a window function, or than joining the layers and merging them.

Exact counts stay slow, so capped counts are preferred. Separate shared and localized tables with fallback still need a test. A stack has at most five layers.

## Change sets

A change set lists entries. Each has an operation (publish, unpublish or delete) and the revision it was based on. Its states are open, checking, live, folding, done and failed.

Publishing works in four steps (DAT-23):

1. **Check.** Validate every entry, reference, unique value and permission. Stop if a base revision is stale. The user rebases it or accepts the overwrite.
2. **Flip.** One small transaction marks the set live. Published reads now include its layer, so all entries appear together.
3. **Fold.** A job copies entries into the published rows, 200 at a time, and removes the layer rows. Readers see no difference.
4. **Finish.** Remove the set from the live list.

Up to 200 entries, all steps share one transaction. The limit is 5,000 entries. The live list is read in the same SQL statement as the data. Otherwise a reader could use an old list with half-folded rows.

Only one set per workspace can be live or folding, which keeps that lookup to a single value. An edit to a document waiting to be folded folds it first. Each entry gets its commit record when folded, with the flip as its cause. If folding stops, the job resumes and readers see no change. Undo creates a new change set from the earlier revisions. Layer storage, planning and publishing are core. The drafts plugin owns screens, policy and workflow.

This is a prototype decision. It has not been tested with concurrent edits, history or Galera.

## Uniqueness

A plain collection uses a normal unique index. A layered collection cannot, because a draft and its published row may share a slug. It uses a claims table (DAT-25): workspace, constraint, scope and value form the key, and the row names the owning document.

- All layers of one document share a claim. Another document gets `data.conflict`.
- Drafts claim values too, so publishing cannot fail on a duplicate.
- A claim ends when no layer uses the value.
- The scope can include the locale or another field.
- Values are folded first if the rule ignores case. Values over 512 characters are hashed.
- Null makes no claim.

## Typed index tables

Top-level fields are real columns. Index tables hold only declared values inside JSON and runtime fields. Each collection has up to four: text, number, time and reference. A row holds workspace, record row, field ID, position and value.

Only changed values are written. Each indexed value adds write cost. Limits: 20 indexed fields per collection, 100 values per list.

Sorting by an index table needs a join-order hint on MariaDB. It was far slower without one in early tests.

A new index is `building`, then `ready`. Writes maintain it at once while a job fills old records. Queries on that field return `data.index_building` until a check passes.

## Changing the schema

The differ compares two IRs by ID, so it never guesses a rename and needs no database (DAT-27). It writes one unfinished migration, which is finished before merge ([S-023.2](../../specs/S-023-plan-a-migration.md), DEV-06).

| Class       | Examples                                           | Handling                                                |
| ----------- | -------------------------------------------------- | ------------------------------------------------------- |
| Instant     | Add optional field, change length limit            | One release                                             |
| Name only   | Rename a field                                     | Only the model changes; the column keeps its first name |
| Backfill    | Required field, new index, new stored field        | Add, fill, verify, enforce                              |
| Convert     | Text to number, single to multiple, make localized | Refused for now. The plan is a new column, see below    |
| Destructive | Remove a field or collection                       | Explicit confirmation, dropped a release later          |

[S-023](../../specs/S-023-plan-a-migration.md) lists what a migration can do today. It refuses a change of type, and removing an option or a state.

The plan for a change of type: it keeps the field ID but gets a new column. The new release writes both columns, a job converts old rows, and reads switch when the check passes. Failed rows are listed with ID and reason. The author fixes them, gives a fill value or stops. Nothing silently becomes null. Altering the column in place would [rewrite the table under an exclusive lock](https://www.postgresql.org/docs/current/sql-altertable.html) on PostgreSQL in most cases, and [needs a copy](https://mariadb.com/docs/server/server-usage/storage-engines/innodb/innodb-online-ddl/innodb-online-ddl-operations-with-the-instant-alter-algorithm) on MariaDB.

JSON content carries the version of its component. Readers upgrade old versions with a pure function, and a job rewrites them later. Restored revisions use the same upgrade.

## Depends on

- DAT-10, DAT-12, DAT-40: JSON index tables, layered rows and fallback order.
- DAT-03, DAT-05, OPS-01: schema in Git, stable IDs, staged migrations.
- AUT-02: layer and record rules are compiled into one plan.
- BEH-03: folding, backfills and rebuilds are jobs.

## Affects

- AUT-01: grants need an optional layer rule.
- BEH-02: caches must be cleared at the flip, not at each fold.
- DAT-14: runtime fields inherit index limits and states.
- EXP-01: needs stack, conflict and index-building displays.
- Drafts plugin: supplies screens and policy; storage and planning are core.
