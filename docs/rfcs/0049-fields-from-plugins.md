# RFC 49: Fields from plugins

Status: accepted

Stories: S-073 without the workspace that turns a plugin off, S-021.5 and S-021.6 for added fields, the third criterion of S-021.7, and S-013.1 for what a plugin adds

Decisions used: DAT-05, DAT-06, DAT-45, CON-16 (Agreed); FND-13, FND-14, DAT-46, EVO-08 (Recommended)

Decisions added or changed: none

## Summary

A plugin can add a field to a collection of the app or of another plugin. It is a column in the same table and a field like any other: saved, found, shown in REST and kept in the history. It has one name everywhere, `csat_skip`. Nobody may read or change it before a role names it. When the plugin goes, the column stays with its values, and nobody sees it until the plugin comes back.

## Example

In the plugin `csat`, `schema/ticket.json`:

```json
{
  "format": 1,
  "extends": "ticket",
  "fields": [{ "id": "fld_cs_skp", "name": "skip", "type": "boolean", "default": false, "personal": false }]
}
```

In its manifest: `"extends": { "ticket": ["skip"] }`. The app names the field in a role:

```ts
allow("ticket.read", { fields: ["title", "status", "csat_skip"] }),
allow("ticket.update", { fields: ["status", "csat_skip"] }),
```

And Ana works with it:

```
PATCH /w/acme/api/v1/tickets/0192…            If-Match: "7"            { "csat_skip": true }
GET   /w/acme/api/v1/tickets?filter[csat_skip]=true&sort=-createdAt
```

The app disables `csat`. The next migration hides the field: the column stays, and `csat_skip` is a name that nobody knows. Two months later, `csat` is back. Each ticket has the value that it had, and those from the time between have none.

## Rules

### The file

1. A schema file with `extends` adds fields to the collection with that name. It has `format`, `extends` and `fields`, and may have `indexes`. Any other key gives `schema.unknown_key`. This takes the place of RFC 13 rule 12.
2. Only a plugin has such files. One in the app gives `schema.wrong_owner`.
3. A plugin has at most one such file for a collection. A second gives `schema.duplicate_name`, with both places.
4. The collection is one of the app or of another enabled plugin. One that is not there gives `schema.unknown_collection`, one of the plugin itself `schema.wrong_owner`. One of the core, one with `"extendable": false` and one that is append-only give `schema.closed_collection`, which names the plugin and the collection.
5. The fields are checked by the rules of RFC 13. Beyond that:

   | What                                                                                             | Code                       | Why                                                           |
   | ------------------------------------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------- |
   | `"required": true`                                                                               | `schema.required_addition` | Without the plugin, nobody could save                         |
   | The type `state`                                                                                 | `schema.invalid_addition`  | It could lock a record of somebody else                       |
   | The type `number`                                                                                | `schema.invalid_addition`  | Records that exist cannot get one (RFC 18 rule 21)            |
   | The type `total`                                                                                 | `schema.invalid_addition`  | Its entries belong to the owner of the record (RFC 41 rule 2) |
   | A relation to a collection that is not global, with `onDelete` other than `unlink` or without it | `schema.invalid_addition`  | It would delete the record or hold back another one           |
   | `unique` together with `default`                                                                 | `schema.invalid_addition`  | The second record could not be saved                          |

6. The manifest has `extends`: an object with the name of each collection and the list of the names in the file. A name that stands only in one of the two gives `schema.manifest_mismatch`, as in RFC 13 rule 36. RFC 9 rule 39 allows the key.
7. An index in such a file names at least one field of the file. Otherwise it gives `schema.invalid_addition`. A name in it means a field of the file first, and then one of the collection. So a field that the owner adds later never changes what an index means.

### One name

8. In the model, the `name` of an added field is the key of the plugin, an underscore and the name in the file: `csat_skip`. Its `owner` is the key. Merging puts the two together, and nothing else does.
9. This is its name everywhere: in roles and conditions, `writes`, change hooks, code, REST, types, history and errors. `csat.skip` is no name of a field. An error about the schema file shows the name that stands in the file.
10. A key has no underscore, and neither has the name of a field in a file. So no name can mean two fields. If the column is taken, such as by a field `csatSkip` of the app, RFC 13 rule 44 holds.
11. The fields of the owner come first in the model, as they stand in the file. The added ones follow, sorted by name with `<`. The indexes of plugins follow those of the owner in the same way, sorted by the key. One that is there already is left out.
12. Everything that the owner wrote is the same with the plugin and without it, except for `pointedAtBy`.

### How many

13. A collection has at most 20 added fields, from all enabled plugins together. More give `schema.too_many_fields`. The error names the collection, the limit, and each plugin with its number. It says how to allow more, and that lists can then become several times slower.
14. The app can allow more in `app.config.json`: `"addedFields": { "ticket": 40 }`, a whole number from 20 to 100. Anything else gives `app.invalid_config`, which names the collection. One that does not exist gives `schema.unknown_collection`.
15. RFC 13 rules 51, 52 and 62 count added fields too. An error then also names each plugin that adds to this collection.

### Reading and changing

16. RFC 22 rule 8 holds with the new name: only a role that names `csat_skip` covers it. It then follows every rule for a field of the owner, also those on locks, versions and history.
17. A new record gets the default, also from somebody who may not set the field.
18. An action or hook of the plugin that writes the field says so as `ticket.csat_skip`. It needs the same two yeses of the app as for every field of the ticket: `mayWrite`, because a write raises the version of the ticket, and `mayUse` for the right of its role.
19. The plugin has no more right to its field than others have. A role of the app can let people set it. What only the plugin may decide belongs in a collection of its own (ADR 3).

### The migration

20. A new added field is "Add a field" of RFC 19 rule 2. Records that exist stay empty, also if there is a default.
21. A migration may have `hiddenFields`, after `hidden`: a list of `{ collection, field }`, the collection by owner and ID, the field as it was last stored. An index of a hidden field names it with its owner (RFC 18 rule 13). The list is sorted by the owner and ID of the collection, then of the field. Without such a field, the key is absent, so the hash of older files stays the same.
22. A plugin that is not enabled any more moves its added fields from `model` to `hiddenFields`. That is one change `hide` for each field, and no loss. A field that an enabled plugin no longer has is removed, and that is a loss (RFC 18 rule 23).
23. `hidden` holds a collection without the fields that others added to it. They stand in `hiddenFields`, each under its own owner. So two plugins can go together, and come back one after the other.
24. A plugin that comes back is compared with `hiddenFields`: one change `show` for each field, and what is different. A field that its new version does not have any more is then removed, with a yes.
25. If the app removes the collection for good, its hidden fields go too. The plan names each of them, and the yes for the collection covers them.
26. RFC 18 rules 28 to 32 hold for a plugin that has only added fields, enabled or hidden. So another package with its key gets the values only after a yes.
27. The steps:

    | Change        | Expand                                               | Contract                                                                                      |
    | ------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
    | Hide a field  | Its default goes. The foreign key of a relation goes | The indexes from `indexes` of the plugin                                                      |
    | Show it again | Its default comes, and the indexes of the plugin     | Links that point nowhere are emptied (rule 28), counted again, and then the foreign key comes |

    The column, a unique index and the index of a relation stay in between.
28. While a field was hidden, a record to which it points could be deleted. `work.unlink` empties such a link, for at most 1,000 records in one transaction. It raises `version` and not `edit_version`, and writes the history with the cause `migration`. Otherwise one deleted record would keep the plugin from coming back.
29. In a new database, a hidden field gets its column too, without default and foreign key.
30. When a migration adds an added field to a collection that has hidden ones, the outcome of `planMigration` has `leftBehind`: the collection, the plugin and the number of its hidden fields. They do not count in rule 13, but they do in RFC 18 rule 22.

### While it is hidden

31. `data` does not read a hidden field, and does not write it. It stays as it is when its record changes (RFC 24 rule 56). A new record has none, because the column has no default then.
32. In the history, its changes are `other: true` (RFC 25 rule 35), until the plugin is back.
33. A record that is deleted takes the value into the trash, and restoring brings it back into the column (RFC 25 rules 16 and 27). A hidden field is not "removed" there, and not "from a newer release". If its value is `unique` and taken by now, restoring leaves it empty.
34. RFC 25 rule 27 gives a new field its default when a record is restored. An added field stays empty instead, as in every other record from before.

### The lock file

35. RFC 15 rule 37 shows a new entry in `extends` as it does each other list: `survey: extends["ticket"] now has "nps"`. For a plugin that is gone, the text goes on: `. Its fields are hidden, and their values stay in the database: ticket.csat_skip`.

## Tables and types

No new table. In `schema` and `database`:

```ts
export interface PluginSchema {
  // as before, and
  readonly extends?: unknown; // as the manifest has it
}
export interface MergeOptions {
  readonly addedFields?: Readonly<Record<string, number>>; // rule 14
}
export function mergeSchema(app: SchemaVersion, plugins: readonly PluginSchema[], options?: MergeOptions): MergeOutcome;

export interface HiddenField {
  readonly collection: Ref;
  readonly field: Field;
}
export function checkModel(model: unknown, further: unknown, hiddenFields?: unknown): CheckOutcome; // gives them too

export interface LeftBehind {
  readonly collection: Ref;
  readonly plugin: string; // its key
  readonly fields: number;
}
```

`checkModel` checks each added and each hidden field by rules 5 and 8, and that the collection of a hidden one is in the model or in `further`. Its target may be missing (RFC 13 rule 75).

## Errors

| Code                        | When           | What to do                                                   |
| --------------------------- | -------------- | ------------------------------------------------------------ |
| `schema.closed_collection`  | Rule 4         | Disable the plugin, or let the owner open the collection     |
| `schema.required_addition`  | Rule 5         | Make the field optional                                      |
| `schema.invalid_addition`   | Rules 5 and 7  | Use a collection of the plugin with a relation to the record |
| `schema.too_many_fields`    | Rule 13        | Disable a plugin, or allow more in `addedFields`             |
| `schema.wrong_owner`        | Rules 2 and 4  | Write the field into the file of the collection              |
| `schema.unknown_collection` | Rules 4 and 14 | Enable the plugin that has it, or correct the name           |
| `schema.manifest_mismatch`  | Rule 6         | Make the manifest and the files the same                     |
| `app.invalid_config`        | Rule 14        | Write a whole number from 20 to 100                          |

These are for the author of a plugin and for the app developer. Whoever uses the app gets the errors of any other field.

## Security and tenancy

- **A plugin opens nothing.** Its field is closed until the app names it, also in roles that cover "all fields" (16).
- **A plugin changes nothing of others.** It cannot make a save fail by a required field, lock a record, delete it or hold it back (5).
- **One yes is not hidden in another.** That a plugin may add a field does not let it write one (18).
- **Another package with the same key** gets no values without a yes (26).
- **Personal data in a hidden field** is still there. Whoever erases a person has to reach it too. The design for that has to say how.
- **Two at the same time:** one row and one version, so the rules of RFC 24 are enough.
- **Workspaces:** no new table, and no new way to a record.

## What we did not choose, and why

- **`csat.skip` in roles and code, `csat_skip` in the table.** RFC 22 had it, and it is built in part. But a dot also stands before a field behind a relation: `customer.csat.skip` could be read in two ways. A person would also have to know two names for one field.
- **The short name `skip` as long as it is free.** A second plugin, or a field of the app, would then change the name for every client.
- **A side table for each plugin.** Lists with fields of three plugins took twice as long (ADR 4).
- **Hidden fields in `model`, with a mark.** Everything that reads the model would have to leave them out, and one that forgets it shows them.
- **Keeping the default while the plugin is disabled.** Tickets from this time would then have a value that nobody gave them.
- **Refusing to bring a plugin back when a link is broken.** Nobody could repair a link in a field that nobody sees.

## How to test it

Rules 20 to 34 on both databases. All of it with an app and two plugins, `csat` and one whose key has a hyphen.

| Rules    | What is tried                                                                                                                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 7   | Each criterion of S-021.5 on added fields. Each line of rule 5. A plugin that adds to a collection of another plugin, with that one enabled and not. An index with a name that both have                                                                                             |
| 8 to 12  | The whole model with both plugins, written out. A field `csatSkip` of the app. The plugins in another order: the same hash. Without plugins: the model of today, byte for byte                                                                                                       |
| 13 to 15 | 20, 21, 40 and 41 fields, and 19, 101 and 20.5 in the configuration                                                                                                                                                                                                                  |
| 16 to 19 | Each criterion of S-073.2 through REST. A role without `fields`, one with `except`, one that names the field. `restricted` names it. The plugin writes without each of the two yeses                                                                                                 |
| 20 to 30 | Add, hide, save and delete, show again: values, defaults, keys and indexes after each step equal `tablesOf`. A target that was deleted in between: the link is empty and the history says why. The older release saves while the field is hidden. Killed at each step, and run again |
| 23, 26   | Two plugins that add to the same collection of the app: both go, and come back in both orders. One plugin that adds to the other: both go and come back together. Another package with the same key                                                                                  |
| 31 to 34 | A ticket that is deleted while the field is hidden and restored after, and the other way round. A ticket from before the plugin, restored while it is enabled: empty                                                                                                                 |
| 35       | The lock file of S-013.1                                                                                                                                                                                                                                                             |

Nothing of this has been tried. The speed was measured for ADR 4. On a Galera cluster it has to be measured before the first release.

## What this changes in other RFCs

- **RFC 5:** `extends` works, in the form that it has there.
- **RFC 9 rule 39, RFC 13 rules 12, 68 and 71, RFC 15 rule 37:** rules 6, 1, 11, 12 and 35.
- **RFC 18 rules 3, 5, 17, 18 and 28:** rules 21 to 26. **RFC 19 rules 2 and 29:** rules 27 to 29.
- **RFC 22 rules 8 and 11:** the name, changed with this RFC.
- **RFC 25 rule 27:** rules 33 and 34.

## Not decided here

- **A workspace that turns a plugin off for itself** (the fourth criterion of S-073.3): with the design for the settings of a workspace.
- **Roles that an administrator made** and that name a hidden field (S-025.4): with the design for such roles. A role in `access/` gives `access.invalid_rule`, which names role and field.
- **Added fields in a collection with drafts or languages** (RFC 44). Until that is built, nothing is needed. Then such a field stands in the tables of drafts too.
- **Deleting for good what a plugin left behind** (EVO-08).
- **An index of the app over an added field.** It would keep the app from starting without the plugin.

## Changes

- 2026-12-24, rule 21: a hidden field in an index. The test of rules 23 and 26: a plugin that adds to another one needs it, so it cannot come back alone.
