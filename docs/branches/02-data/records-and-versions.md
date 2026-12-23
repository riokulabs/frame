# Records and versions

Nested content is stored as JSON with indexes beside it. Drafts and releases are opt-in, so simple records stay simple.

## Shared condition language

Permissions, saved views, automation rules and conditional fields all use one condition tree. It runs as SQL or in memory, can be stored as JSON, and has one editor in the admin. It refers to stable field IDs and has size limits.

## How JSON data stays useful

Components, blocks and rich text are stored as validated JSON. When a record is saved, declared values and every embedded reference are copied into typed index tables in the same transaction. Runtime fields use the same mechanism. Filtering then works the same way on PostgreSQL and MariaDB, at the cost of extra writes for each indexed value.

## Drafts, locales and releases

A collection that opts in has one shared row per document and variant. If it has locales, translated fields sit in a second row per document, variant and locale. A variant is `published`, `draft` or a named release. A read supplies an ordered overlay, such as release, then draft, then published, and the planner returns the first match. Collections without variants keep one row per record and plain queries. The core owns this storage, planning and publishing. The drafts plugin owns screens, policy and workflow.

A release is a change set: an object with its own state, contents and result for each entry. Each entry stores the revision it started from, so a conflict with another release can be detected.

## Relations

- Each relation declares what happens on delete. The same for unpublish comes with drafts.
- A missing target and a forbidden target look the same to the reader.
- A record can point to several others ([S-054](../../specs/S-054-point-to-several-records.md)). An order for these links is planned, and so are trees. A relation declared as a tree also stores each record’s ancestor path. Tree screens are a plugin.
- Two records can be merged, if their collection allows it ([S-068.2](../../specs/S-068-one-record-under-several-names.md)). The merged one keeps its old ID, which leads to the surviving record for reads and writes.

## History

One record of every change is written at the lowest layer, with who made it and what caused it. Audit, events and activity timelines all read from it. The record has a lasting envelope and a payload of old and new values that can be removed. Restorable versions are stored separately and can expire.

## Record numbers

Numbers such as ticket numbers are unique and increasing within a workspace, but can have gaps. This avoids a hot row on Galera. They have their own field type, number (DAT-44). Numbers without gaps come from the strict numbering plugin.
