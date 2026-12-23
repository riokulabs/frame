# Fields, types and other additions

A plugin can add almost anything, but it can never change or remove what another plugin owns. Every addition is declared in its manifest and recorded with its owner. [S-021](../../specs/S-021-one-model-from-all-schema-files.md) decides what is refused today.

## What a plugin can add

| Addition                         | Rule                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Collections                      | Named under its `key`, with stable IDs. Scope is explicit                                                                      |
| Fields on another collection     | Allowed unless the owner closed it. Rules below                                                                                |
| Actions                          | `key.collection.verb`. Each declares input, output and risk. Its permission has its name                                       |
| States                           | None on the collection of another owner. A slot that the owner opens may come later (BEH-04)                                   |
| Admin screens                    | Ready-built files, listed in the manifest and loaded at run time (EXP-04)                                                      |
| Workspace steps                  | Setup, export and purge. A plugin that keeps personal data outside collections must also provide `privacy.subject` (TRU-08)    |
| Field types, condition operators | Entries in two registries. Rules below                                                                                         |
| Edges                            | An entry in the `core.edges` registry. An edge receives the action catalog and can only run actions and ask questions (CON-01) |
| Jobs, timers, events, settings   | Declared in the manifest under its `key`                                                                                       |

## Field types and condition operators

Both are registries (FND-19). An entry must work the same in both databases and in memory (DAT-11).

| A field type supplies                                   | An operator supplies                  |
| ------------------------------------------------------- | ------------------------------------- |
| A column built from core column types, for both engines | The field types it accepts            |
| JSON form and validation                                | An argument schema                    |
| Rule for equality and order, or none                    | SQL for PostgreSQL and for MariaDB    |
| Form and display controls                               | A version that runs in memory         |
| Allowed operators                                       | A cost, and whether an index can help |

- SQL is built from typed parts with bound values. The entry receives a field reference, never the whole query.
- An operator never receives a missing value. The core handles null first, and access rules require presence (DAT-21, AUT-06).
- One test suite compares all three versions on generated data. A difference blocks publishing.
- A plugin cannot be removed while a live field uses its type. Change those fields first.

## Fields on another plugin's collection

A plugin may add to a collection, never alter or remove (FND-13). [S-021.5](../../specs/S-021-one-model-from-all-schema-files.md) has the rules, among them:

- The field gets its own stable ID and records its owner.
- It is never required, so writes still work when the plugin is gone. A right to the collection does not cover it, neither for reading nor for changing, until a role names it ([S-025.3](../../specs/S-025-one-rule-for-every-way-to-a-record.md)). What the plugin keeps about the record stays in the plugin’s own collection (DAT-46).
- The column lives in the same table. Filters, access and versions then work without joins, and the record keeps one version (DAT-06). The column is named after the plugin’s key and the field, such as csat\_skip (DAT-45).
- Its API name starts with the plugin's `key`, such as `seo_title`.
- The plugin may add indexes on its own fields. An index on a field of another owner is refused. So are a state field, and a relation that deletes the record or keeps another one from being deleted.
- The owner may close a collection with `"extendable": false`. The default is open. Append-only and security collections are closed.
- At most 20 added fields per collection, from all plugins together. The application can raise that for one collection, to 100 at most ([ADR 4](../../decisions/adr/0004-added-fields-are-columns-with-a-limit.md)). Beyond that, use a separate collection with a one-to-one relation.

Hiding an added field, or giving it another name, is not possible yet. Fields that a workspace adds at run time are a separate feature (DAT-14).

## Depends on

- FND-09, FND-10: define registries and the manifest.
- DAT-03, DAT-05: put added fields in Git with a permanent identity.
- DAT-06: keeps one version per record.
- DAT-16, DAT-21: define field types and null behavior.
- CON-01, EXP-04: set the rules for edges and admin screens.

## Affects

- Data: the compiler must record field owners and aliases, and run type and operator tests on both engines.
- Experience: needs a list of admin slots and a control for each added type.
- Tenancy: runs the setup, export and purge steps.
- Trust: calls `privacy.subject` during erasure.
- Evolution: removal must handle added fields (EVO-08).
