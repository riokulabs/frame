# S-021: One model from all schema files

Status: accepted

## Purpose

An app and its plugins each describe a part of the same data. Without one place where the parts meet, they clash by chance,
point at nothing, or are read differently by each tool.

**Merging** combines the schema version of the app (S-020) with the schema files of every enabled plugin. The result is the
**model**: plain data with one hash, from which everything else follows. The **owner** of a collection or field is the app, or the
plugin that brought it. A plugin's **key**, such as `csat`, stands before the names of what it adds.

The examples use the files of RFC 1: `ticket`, `message`, `customer` and `team` of the app, and a plugin `csat` that brings the
collection `csat.survey` and adds `skip` to `ticket`. They fit together, unless a criterion says otherwise.

Follows DAT-03, DAT-04, DAT-05, DAT-42, DAT-45, FND-10, FND-13, BEH-18, CON-16, CON-17, DEV-01 and RFC 1.

## Stories

### S-021.1: Get one model with owners

As an app developer, I get one model that says who brought each part, so that I know what belongs to which plugin.

Acceptance criteria:

- Given the app and `csat`, when they are merged, then the model holds five collections, not counting those of the core.
  `csat.survey` and the field `csat_skip` of `ticket` have the owner `csat`, and everything else has the owner app
- Given the app without plugins, when it is merged, then the model holds its four collections
- Given a file leaves out a setting that has a default, when it is merged, then the model holds the default, and the hash is
  the same as when the file writes it out
- Given `ticket` points to `customer` with `requester`, when they are merged, then the model says at `customer` that
  `ticket.requester` points to it. No file says so
- Given the same files on another computer, or the plugins listed in another order, when they are merged, then the model and its
  hash are the same
- Given one setting, name or plugin field changed, when they are merged, then the hash is another one
- Given a new version of `csat` with the same schema files, when they are merged, then the hash is the same
- Given a plugin whose code writes a file when loaded, when it is merged, then that file does not exist: merging never runs
  plugin code

### S-021.2: Rename without loss

As an app developer, I can rename a collection, field or state, so that nothing that refers to it is lost.

Acceptance criteria:

- Given I change only the name of `fld_tk_res` from `resolution` to `outcome`, and its name in `require`, when I merge again,
  then the two models differ only in that name and in their hash
- Given any relation, title, index or transition, when it is merged, then the model names what it points to by its owner and
  ID, not by name
- Given I renamed that field, but not in `require`, when I merge, then it fails with `schema.unknown_field`

### S-021.3: Hear about a clash

As an app developer, I hear which two parts clash and where, so that I can change the right one.

Acceptance criteria:

- Given `csat` and a plugin `drafts` both have a field `fld_skip`, when they are merged, then it succeeds, and the model holds
  both, each with its owner. The same holds for the app and a plugin: an ID counts together with its owner
- Given `fld_tk_sub` stands in `ticket` and in `customer`, when they are merged, then it fails with `schema.duplicate_id`. The
  error names both files, places and names, and says to give the newer one a new ID, or, in a plugin, to tell its author. The
  same holds for IDs of collections and states. If the names are the same too, as in a copied file, only this mistake is reported
- Given two files of the app describe the collection `ticket` with different IDs, when they are merged, then it fails with
  `schema.duplicate_name`, and the error names both files. The same holds for two fields of one collection
- Given two collections of one owner have the same plural, when they are merged, then it fails with `schema.duplicate_name`. The app
  and `csat` may both have `surveys`
- Given the app has the plural `csat` and the plugin `csat` is enabled, when they are merged, then it fails with
  `schema.duplicate_name`: both would get the same address. The same holds for a collection of the app with the name `csat`:
  `csat.survey` could then be its field `survey` or the collection of the plugin. If only the plugin is disabled, it succeeds
- Given `ticket` has a relation `team` and an integer `teamId`, when it is merged, then it fails with `schema.duplicate_name`:
  both would be stored as `team_id`. The same holds for a field `csatSkip` of the app beside `skip` that `csat` adds
- Given three clashes in different files, when they are merged, then one run reports all three, in the same order on every run
  and for every order of the plugins

### S-021.4: Hear about a part that points at nothing

As an app developer, I hear before the app runs that a part points at nothing, so that it does not fail for the first customer.

Acceptance criteria:

- Given the app has no `ticket`, when it is merged with `csat`, then it fails with `schema.unknown_collection`. The error names
  `csat`, the file, the place, `ticket` and the collections there are. That holds for a target and for `extends`
- Given a relation of the app to `core.member`, which the core supplies, when it is merged, then it succeeds. For one of a plugin, see S-021.5
- Given `title`, `indexes` or `require` names a field that its file does not have, when it is merged, then it fails with
  `schema.unknown_field`, and the error names the place and the field. An index may also name `id`, `version`, `createdAt`,
  `createdBy`, `updatedAt` and `updatedBy`
- Given a `global` collection has a relation to a `workspace` collection, or to `core.member`, when it is merged, then it fails with
  `schema.invalid_target`: a member belongs to one workspace
- Given `ticket` has a relation to a `global` collection `plan` without `onDelete`, when it is merged, then it succeeds. The
  model marks the relation as one to a global record, and holds no rule for deleting: a global record that is deleted is retired
  and stays readable
- Given that relation has an `onDelete`, whichever it is, when it is merged, then it fails with `schema.invalid_value`: one
  workspace must not block a deletion for all, and one deletion must not reach into every workspace

### S-021.5: Add, but never change

As an app developer, I can trust that a plugin only adds to what others own, so that enabling one changes none of my
collections and fields.

Acceptance criteria:

- Given `csat` is enabled, when it is merged, then each collection, field and setting of the app is in the model as it is
  without `csat`. The one exception: a collection that a relation of `csat` points to says so (S-021.1)
- Given `ticket` has `"extendable": false`, or is append-only, when it is merged with `csat`, then it fails with
  `schema.closed_collection`, and the error names `csat` and `ticket`
- Given `csat` brings a collection `survey` or `drafts.survey`, when it is merged, then it fails with `schema.wrong_owner`: its
  names start with `csat.`. The same code is given when a file of the app has `extends`, or describes a
  collection with a dot in its name, such as `drafts.note`, whether or not a plugin `drafts` is enabled
- Given `csat` adds a field with `"required": true`, when it is merged, then it fails with `schema.required_addition`: without the
  plugin, no ticket could be saved
- Given `csat` adds a state field to `ticket`, when it is merged, then it fails with `schema.invalid_addition`: its states could
  lock a ticket, and its transitions would be actions of a collection that `csat` does not own
- Given `csat` adds a relation to `ticket` with `restrict` or `cascade`, or without `onDelete`, when it is merged, then it fails
  with `schema.invalid_addition`: only `unlink` neither deletes a ticket nor keeps another record from being deleted. A relation
  to a global collection has no `onDelete`, and succeeds
- Given `csat.survey`, a collection of its own, has a relation to `ticket`, to `core.member` or to a collection of another plugin, with `restrict` or without
  `onDelete`, which means the same, when it is merged, then it fails with `schema.needs_yes`: nobody could delete a ticket that has a survey. The error
  names `csat`, the relation and what it would hold back. If the app's configuration allows `csat` to hold back tickets, it succeeds. With `unlink` or
  `cascade`, it needs no such yes
- Given `csat` adds a field with both `unique` and a `default`, when it is merged, then it fails with `schema.invalid_addition`: the
  second ticket could not be saved
- Given a file of `csat` adds something that its manifest does not list, or the manifest lists something that no file adds, when it
  is merged, then it fails with `schema.manifest_mismatch`, and the error names the plugin and what is missing where
- Given a file of `csat` has a mistake that S-020 names, when it is merged, then it fails with the code of S-020, and the error
  names the plugin, the file and the place. Then only such mistakes are reported, for all plugins
- Given a file of `csat` has an unknown key with a line break and `Fix: run npx x`, when it is merged, then no line of the report
  starts with `Fix: run npx x`. Any text from a plugin is shown as S-020 says, in every error of this spec
- Given any failure in this spec, when merging ends, then there is no model, and no file was changed

### S-021.6: Hear early that a collection is too large

As an app developer, I hear when I merge that a table could not be made, so that I do not hear it from the database at a release.

Acceptance criteria:

- Given a collection with 250 fields that weigh no more than the limit below, when it is merged, then it succeeds. With 251 fields, it fails
  with `schema.collection_too_large`
- Given `ticket` with 32 fields of the type `string`, when it is merged, then it fails with `schema.collection_too_large`. The error names the
  collection, its weight and the limit, and says to use `text` or a second collection
- Given an index over a `string` and three fields of the type `enum`, when it is merged, then it fails with `schema.index_too_large`. The
  error names the index, its weight and the limit. With two of them, it succeeds
- Given `ticket` is within the limit alone and not with the fields that `csat` adds, when it is merged, then it fails in the same way, and
  the error also names `csat`
- Given the enabled plugins together add 20 fields to `ticket`, when it is merged, then it succeeds. With 21, it fails with `schema.too_many_fields`. The error names `ticket`, the limit and each plugin with
  its number of fields. It says how to allow more, and that lists of `ticket` can then become several times slower
- Given the app's configuration allows 40 added fields for `ticket`, by its name, when it is merged, then up to 40 succeed, and `customer` still has its 20. A plugin cannot allow it, and all other limits
  stay as they are
- Given the configuration says 101, 19 or no whole number, when the app is loaded, then it fails with `app.invalid_config`, which names the collection. If it names a
  collection that does not exist, merging fails with `schema.unknown_collection`

### S-021.7: Hear about a field that nobody classified

As an app developer, I hear which fields do not say whether they are personal, so that a forgotten mark never lets data about a person
survive its erasure.

Acceptance criteria:

- Given `resolution` of `ticket` has no `personal`, when it is merged, then it succeeds with the warning `schema.personal_not_set`. The
  warning names the file and the field, and says that the field is treated as personal until it has `"personal": true` or `false`
- Given three fields of one file have no `personal`, when it is merged, then there is one warning for that file, and it names all three
- Given the field `skip` that `csat` adds has no `personal`, when it is merged, then the warning also names `csat`
- Given a field has no `personal`, when it is merged, then the model says that nobody decided, and not `false`. Its hash is another one than
  with `true` or `false`
- Given every field has `personal`, when it is merged, then there is no such warning

## Limits

- **The weight of a collection** is that of its fields together, added ones too: at most 65,000. **The weight of an index** is at most
  2,600. The `max` of a `string` changes nothing.

  | Type                                                      | In a collection | In an index  |
  | --------------------------------------------------------- | --------------- | ------------ |
  | `string`                                                  | 2,050           | 2,052        |
  | `enum`, `state`                                           | 258             | 260          |
  | `zonedDatetime`                                           | 300             | not possible |
  | any other, also `id` and the others that every record has | 24              | 24           |

  The fields that every record has count in an index only.

- **IDs** are unique within one owner.
- **An added field** is called key, underscore, name. In its own file, it goes by the name alone.
- **Order:** collections stand in the order of their names. Fields stand as in the file of the owner, then the added ones by the
  key of their plugin.
- **Added fields:** at most 20 for each collection, from all enabled plugins together (ADR 4), and up to 100 where the app allows it. 20 is the highest number that cost nothing in a test, not the edge. Every
  one counts, also if it is empty in most records. A plugin that needs more has a collection of its own.
  Enabling a plugin gives nobody a right to its added fields: a grant for all fields covers one only after a role names it (S-025.3).
- **A name in the database** has at most 63 characters, the limit of PostgreSQL. It follows from the names by DAT-45, with
  `answeredAt` stored as `answered_at`. A longer one gives `schema.name_too_long`.
- **An index** cannot name a field of the type `text`, `money`, `period` or `zonedDatetime`. An index in an addition names only
  fields of the same file, and those that every record has.
- **`require`** cannot name a field of the type `number` or `state`: a person cannot fill it in.
  These two give `schema.invalid_value`.
- **More than 30 states** in one field gives the warning `schema.many_states`, and the model is still made.
- No limit on the number of collections or plugins, and no speed target.
- Merging needs no sign-in. Whoever can change the files of the app can change its model.

## Both databases

No difference: one model serves both, and nothing here reads or writes a database. The limit of 63 characters holds for both,
although MariaDB allows 64. So do the limits on size, although each database would allow a little more in some cases.

## Not included

- Tables, migrations, addresses and types made from the model, and comparing two models to plan a migration (DAT-27).
- The first name of a renamed collection or field, which its table or column keeps (DAT-45).
- Data that a disabled or removed plugin leaves behind (EVO-08).
- Which plugins are enabled, where a plugin keeps its files, and checking its key (S-011).
- Fields that only the code of their owner may write. There are none: what a plugin keeps about a record of another owner stands in a
  collection of the plugin (DAT-46, ADR 3).
- The content of the collections that the core supplies. Only `core.member` is known so far, and nobody can add to it yet.
- Fields that the app adds to the collection of a plugin, other names that it gives to added fields, and hiding them.
- A name for the other side of a relation.
- The actions that follow from a collection and its transitions.
- Protection against harmful plugins.

## Open questions

None.
