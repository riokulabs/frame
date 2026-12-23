# 2. Data

Data describes, stores, finds and changes every record.

## Main parts

| Part              | What it covers                                     |
| ----------------- | -------------------------------------------------- |
| Schema            | Collections, fields, stable IDs and runtime fields |
| Write path        | Validation, version checks and transactions        |
| Queries           | Filters, sorting, paging, relations and limits     |
| Relations         | Links, ordering, trees and what happens on delete  |
| Versions          | Drafts, locales, releases and previews             |
| History           | One record of every change                         |
| Storage engines   | PostgreSQL, MariaDB, replicas and Galera           |
| Files and media   | Uploads, processing and access                     |
| Search            | Built-in search and external engines               |
| Import and export | Moving data with stable IDs                        |

## Connects to

- **Tenancy** decides which database holds a record.
- **Authorization** adds its conditions to every query.
- **Behavior** is the only caller that changes data.
- **Trust** and **Connectivity** both read the change history.

## Direction so far

- PostgreSQL and MariaDB are equals.
- Nested content is validated JSON, with typed index tables beside it.
- Writes that replace values check the record’s version. Counters and tags do not need to.
- Drafts and releases are opt-in and designed together.

## Detail pages

- Schema: how schema files, stable IDs and runtime fields work
- Storage and writes: the rules every write follows and what differs by engine
- Records and versions: conditions, drafts, relations and history in brief
- Fields and relations: field types, column mapping, links, delete rules and trees
- Writes and history: the write sequence, versions, commit records, trash and merges
- Queries and conditions: the query document, paging, cost limits and null rules
- Layers and schema change: drafts, locales, publishing, uniqueness and field type changes
- Files and media: uploads, processing and access to files
- Search: built-in search and external engines
- Import, export and reporting: moving data in and out, and totals
- Time and language: dates, zones, translation and text comparison
