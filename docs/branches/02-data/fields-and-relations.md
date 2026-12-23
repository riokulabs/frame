# Fields and relations

Every field type has one meaning, one wire format and one column mapping per engine, and a value that both engines cannot store exactly is rejected before it reaches SQL (DAT-16). This page refines Schema and Records and versions. [S-020](../../specs/S-020-read-the-schema-files.md) says what a schema file can hold today. It has no `secret` yet, no relation with data of its own, and no tree.

The minimums are PostgreSQL 16 and MariaDB 11.8 (EVO-09). Our first tests used an older MariaDB. Conditions, sorted lists, layers and the rules for writing were tested again on 11.8, and gave the same results as on PostgreSQL ([report](../../spikes/minimum-versions.md)). That test had numbers, text, yes or no, times and decimals, not every type below.

## Field types

| Type                  | JSON form                       | PostgreSQL                    | MariaDB                             | Limits and notes                                                            |
| --------------------- | ------------------------------- | ----------------------------- | ----------------------------------- | --------------------------------------------------------------------------- |
| string                | string                          | `varchar(512)`, collation `C` | `varchar(512)`, `utf8mb4_nopad_bin` | Up to 512 characters, indexable                                             |
| text                  | string                          | text                          | mediumtext                          | 1 MB default, not sortable                                                  |
| integer               | number                          | bigint                        | bigint                              | JavaScript safe range                                                       |
| bigint                | string                          | bigint                        | bigint                              | Full 64-bit range                                                           |
| decimal               | string                          | numeric(p,s)                  | decimal(p,s)                        | p up to 38; NaN refused; extra digits are an error                          |
| money                 | amount string and currency code | `numeric(19,4)`, `char(3)`    | `decimal(19,4)`, `char(3)`          | Sums must group by currency; core never converts or picks a rounding rule   |
| float                 | number                          | double precision              | double                              | Never for money; no equality filter                                         |
| boolean               | boolean                         | boolean                       | boolean                             |                                                                             |
| date                  | YYYY-MM-DD                      | date                          | date                                | Years 1000 to 9999                                                          |
| time                  | HH:MM:SS                        | time(0)                       | time(0)                             | 00:00:00 to 23:59:59                                                        |
| datetime              | RFC 3339, UTC                   | timestamptz(3)                | `datetime(3)`, UTC                  | Milliseconds                                                                |
| zonedDatetime         | local time, zone name           | local time, zone, derived UTC | same                                | For future events (DAT-39)                                                  |
| period                | start, end                      | two `datetime` columns        | two `datetime` columns              | Start included, end excluded; an open end is null                           |
| enum                  | string key                      | varchar(64)                   | varchar(64)                         | Options live in schema, labels are separate                                 |
| json                  | any                             | jsonb                         | json                                | Validated by a declared schema                                              |
| richText              | versioned node tree             | jsonb                         | json                                | At most 12 node levels                                                      |
| `component`, `blocks` | object, array                   | jsonb                         | json                                | At most 5 levels, 500 blocks; every block has a permanent ID                |
| `relation`, `file`    | ID                              | uuid                          | uuid                                | See Relations                                                               |
| secret                | never returned                  | bytea                         | blob                                | (TRU-01)                                                                    |
| number                | number                          | bigint                        | bigint                              | Set by the system, rising and unique in a workspace, may have gaps (DAT-44) |
| state                 | string name                     | varchar(64)                   | varchar(64)                         | Stores the state’s ID. Changes only through transitions (BEH-18)            |

Native enums are not used. Removing or reordering options would become a table change, and options must differ between old and new processes during a deploy.

String columns are always 512 wide. The smaller limit an author declares is checked by the validator, so changing it needs no table change. The width is chosen to fit the index limits of both engines.

### Values that a plugin keeps about a record

They stay in the plugin’s own collection, which points to the record (DAT-46). Access rules decide who else may change them there. A field on the record itself was tested. Its writes made edits fail that name the full `version`. A list that shows or sorts by such a value needs a join.

### Names in the database

| Thing                         | Table or column            | Example        |
| ----------------------------- | -------------------------- | -------------- |
| Collection of the application | Its first name             | `ticket`       |
| Collection of a plugin        | Key, two underscores, name | `csat__survey` |
| Field a plugin adds           | Key, one underscore, name  | `csat_skip`    |
| Relation                      | Field name plus `_id`      | `team_id`      |
| Table of the framework        | `sys_`                     | `sys_commit`   |

A rename never changes these names. Every name is quoted in generated SQL, because users will choose reserved words such as `order` or `key` (DAT-45). A collection cannot be called `sys`, start with `sys_` or contain two underscores.

## Differences the mapper removes

| Input                                             | PostgreSQL      | MariaDB                                                                                                           | Rule                                       |
| ------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| More digits than the column holds: `.1239` into 3 | .124            | .123                                                                                                              | The application cuts to milliseconds first |
| Duplicate JSON keys                               | Last value kept | Text kept; [functions see the first](https://mariadb.com/docs/server/reference/data-types/string-data-types/json) | Refused                                    |
| `\u0000` in JSON                                  | Error           | Accepted                                                                                                          | Refused everywhere                         |
| JSON nested 32 levels                             | Accepted        | Rejected before 12.1                                                                                              | See below                                  |

MariaDB [removes the JSON depth limit in 12.1](https://mariadb.org/make-json-depth-unlimited-new-feature-in-mariadb-12-1/), which is above our minimum of 11.8. Blocks are therefore stored as a flat list. Each block has an ID, type, parent, slot and position. The API still returns a tree. Nesting blocks then adds no JSON depth, and block IDs give patches a stable target. The compiler calculates the deepest possible value and refuses a schema that can exceed 30.

Text is normalized to Unicode NFC on input. JSON key order is never promised. Numbers inside JSON must be in the safe range; larger ones are strings.

## Relations

| Shape                 | Storage                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| To-one                | `<field>_id` column with a composite foreign key on `(workspace_id, id)`                               |
| To-many               | One link table per relation                                                                            |
| Any-record            | Collection ID and record ID from a declared list of targets, with a foreign key to the record registry |
| Link with data        | An ordinary collection named in `through`; queries cross it as one step                                |
| Reference inside JSON | Copied to the reference index table, with a foreign key to the registry                                |

The **record registry** is one small table: workspace, record ID, collection, state and alias (DAT-17). The compiler adds a collection to it when that collection can be an any-record or embedded target, can be merged, or has external IDs. Other collections skip it. In early tests it made inserts noticeably slower.

Links have no order of their own yet, and come by the ID of their target ([S-054](../../specs/S-054-point-to-several-records.md)). The plan for an order uses a short text key between two neighbors, so moving one item writes one row. Equal keys are ordered by ID. Keys longer than 64 characters trigger a rebalance.

References point to a document, never to a draft, locale or version. A workspace record may reference a global record, but the reverse is refused. If the global record is in another database, there is no foreign key: the action checks the target, and a later loss reads as unavailable. Such a relation has no `onDelete`: a deleted global record is retired and stays readable ([S-021.4](../../specs/S-021-one-model-from-all-schema-files.md)).

## Delete and unpublish

| Event                                        | Choices                         | Default                |
| -------------------------------------------- | ------------------------------- | ---------------------- |
| Delete target                                | `restrict`, `unlink`, `cascade` | restrict               |
| Unpublish target                             | `hide`, `restrict`, `cascade`   | `hide`, with a warning |
| Publish a source whose target is unpublished | `warn`, `restrict`              | warn                   |

Only the first row exists today. The other two come with drafts. `unlink` is not allowed on a required relation, and `cascade` not on a relation to several records ([S-054.1](../../specs/S-054-point-to-several-records.md)). A cascade needs delete permission on each affected collection. Append-only children and collections owned by a plugin are the exception: the permission on the parent is enough, because nobody can hold a delete permission for the first, and the plugin’s schema decides for the second (DAT-47). Above 500 records it fails with `data.too_many_records` ([S-049](../../specs/S-049-save-a-record-and-know-its-history.md)). A batch job for more is planned (BEH-03). The core applies these rules in the action, so each removal gets a commit record. Database foreign keys use only `RESTRICT`, as a backstop.

An embedded reference is never edited out of rich text. Its target simply reads as unavailable.

## Trees

An ordinary self-relation stores only its parent. One that declares `"tree": true` also stores its path, made of the ancestors' IDs (DAT-18). The conditions `within` and `ancestorOf` then become an index range.

| Rule                  | Default                                                                          |
| --------------------- | -------------------------------------------------------------------------------- |
| Depth                 | 16 levels; 5 for a tree used by role scopes (AUT-07)                             |
| Move                  | One transaction up to 5,000 descendants                                          |
| Larger move           | Refused for scope trees; a batch job for others, which shows `moving` until done |
| Cycle or excess depth | Refused before writing                                                           |

Only the moved record gets a new version and commit record. Paths of its descendants are derived data. A move locks one guard row per tree, and creating a child takes a shared lock on it. Without that lock, a new child could keep its old path. During a batched move some descendants still match the old place.

Tree screens, menus and drag-and-drop are a plugin.

## Depends on

- DAT-01, DAT-04: one mapping per engine, generated from the IR.
- DAT-05, DAT-08: stable field IDs and UUIDv7 record IDs.
- DAT-10: nested content is JSON with index tables.
- TEN-02: every key starts with the workspace.
- DAT-39, UCS-04: time, decimal and money meanings.

## Affects

- DAT-21, DAT-25, DAT-27: comparison, uniqueness and conversions use these types.
- CON-01: every edge uses these wire formats.
- EXP-01: each type needs one editor and one filter control.
- AUT-07: role scopes use the stored path.
- Plugins: comments, tags and attachments can link to any registered record.
