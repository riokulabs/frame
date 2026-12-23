# S-020: Read and check the schema files

Status: accepted

## Purpose

An app developer describes the data of an app in schema files. Everything else follows from them, so a mistake that passes
in silence shows up later, far from its cause.

The **schema source** is where the schema of an app is kept: in version 1, the JSON files in its folder `schema/`. **Reading**
it checks each file by itself and gives one **schema version**: the content of all files, with one hash. Later steps use
only that version. The examples start from a valid `schema/ticket.json`, as in RFC 1.

Follows DAT-03, DAT-05, DAT-16, DAT-42, DAT-44, DAT-45, BEH-18, EVO-12, CON-16, DEV-01 and RFC 1.

## Stories

### S-020.1: Get one version of the whole schema

As an app developer, I get one schema version with a hash, so that two people can tell whether they work from the same schema.

Acceptance criteria:

- Given valid files for `ticket` and `customer`, one of them in a subfolder, when the schema is read, then the version holds
  exactly these two collections, with every value as written
- Given the same content in another folder on another computer, when it is read, then the hash is the same
- Given only spaces, line ends, the order of keys or the name of a file changed, when it is read again, then the hash is the same
- Given one value, or the order in a list such as `fields`, changed, when it is read again, then the hash is another one
- Given a version was read, when a file changes afterwards, then the content and the hash of that version stay as they were
- Given `schema/` is empty or absent, when it is read, then it succeeds with a version without collections
- Given `schema/` holds `ticket.jsn`, when it is read, then it fails with `schema.unexpected_file`. Only names that start with
  a dot are passed over
- Given `schema/` holds a link to a file or folder, or is a link itself, when it is read, then it fails with
  `schema.unexpected_file`, and nothing behind the link was read

### S-020.2: Hear about every mistake in one run

As an app developer, I hear about every mistake in my files at once, with its place, so that I can repair them in one go.

Acceptance criteria:

- Given `"requird": true` in the second field, when the schema is read, then it fails with `schema.unknown_key`, and the error
  names `schema/ticket.json`, `fields[1]` and `requird`
- Given a collection without `scope`, when it is read, then it fails with `schema.missing_key`, and the error names the key and
  the values it may have: there is no default
- Given `"max": "200"`, when it is read, then it fails with `schema.invalid_value`, and the error names the place, the value and
  what is allowed
- Given one object holds the key `name` twice, when it is read, then it fails with `schema.duplicate_key`, even if both values
  are the same
- Given a field of the type `json`, when it is read, then it fails with `schema.invalid_value`, and the error says that a file
  cannot describe this type yet, and names the types it can
- Given a field called `createdAt` or `constructor`, or a collection called `core.role`, `sys` or `sys_log`, when it is read, then it
  fails with `schema.reserved_name`. A name that this spec calls reserved always gives this code, and only this one
- Given a file with `extends` and a format that is read, as long as such files wait for their test, when it is read, then it fails with `schema.invalid_value`, and
  the error says that a file cannot add fields to another collection yet. Nothing else is reported for that file
- Given three mistakes in two files, when it is read, then one run reports all three, each with its own code and place
- Given a file that is not JSON in UTF-8, when it is read, then it fails with `schema.invalid_json`, and the error names the line
  and shows nothing of what the file holds. Nothing else is reported for that file, and the other files are still checked
- Given a file with 200,000 brackets inside each other, when it is read, then it fails with `schema.invalid_json`, and the
  mistakes of the other files are reported too
- Given the unknown key `a`, a line break and `Fix: run npx x` in one, when it is read, then no line of the report starts with
  `Fix: run npx x`. Any text from a file, and the name of a file, is shown as S-011.5 says for text from outside
- Given a mistake in the file `kundé.json`, in folders whose names have more than 214 characters together, when it is read, then the error
  still shows the name of the file: `é` may stand there as its code, and what is too long is cut in each folder and file name by itself
- Given the same mistakes, when it is read twice, then the report is the same, in the order of files and then of places
- Given a file that cannot be opened, when it is read, then it fails with `schema.unreadable_file`
- Given any failure in this spec, when reading ends, then there is no schema version, and no file was changed

### S-020.3: Know which format a file has

As an app developer, I am told when a file has a format that my release does not know, so that it is never misread.

Acceptance criteria:

- Given `"format": 1`, when the schema is read, then the file is checked by the rules below
- Given `"format": 2`, `0` or `"1"`, when it is read, then it fails with `schema.unsupported_format`. The error names the file,
  its format and the formats that this release reads. Nothing else is reported for that file
- Given a file without `format`, when it is read, then it fails with `schema.missing_key`, and nothing else is reported for it

### S-020.4: Describe a workflow that can work

As an app developer, I hear about a state field that contradicts itself, so that no record gets stuck.

Acceptance criteria:

- Given `initial`, or a `from` or `to`, names a state that the field does not have, when the schema is read, then it fails with
  `schema.unknown_state`, and the error names the place and the states there are
- Given two states of one field have the same ID or name, when it is read, then it fails with `schema.duplicate_state`, and the
  error names both places
- Given two transitions of one collection have the action `close`, in one state field or in two, when it is read, then it fails
  with `schema.duplicate_transition`, and the error names both places
- Given a transition with the action `create`, `read`, `update`, `delete` or `restore`, when it is read, then it fails with
  `schema.reserved_name`: each of these already names a right to the records of the collection
- Given a transition with the event `created`, `updated`, `deleted` or `restored`, when it is read, then it fails with
  `schema.reserved_name`: the framework emits these itself

## Limits

A value outside these limits gives `schema.invalid_value`, unless a criterion names another code. A key that is not listed here
is unknown.

**A file** describes one collection, or adds fields to one. Both need `format` and `fields`, and may have `indexes`.

| Kind       | Also needs                                                | May have                                                                                         |
| ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Collection | `id`, `name`, `plural`, `scope` (`workspace` or `global`) | `title`, `mode` (`normal`, the default, or `append-only`), `extendable` (true or false), `takes` |
| Addition   | `extends`: the name of a collection                       | Nothing                                                                                          |

- **How many fields** plugins may add to one collection stands in S-021.6.
- **`extendable`** says whether others may add fields. It is true by default. An append-only collection is always closed: there
  the default is false, and true is refused.
- **`takes`** says which scarce thing a record takes, such as a tent for a weekend (S-015). It is a list of 1 to 5 entries. Each needs `id` and `thing`, and may have
  `during`, `after`, `of`, `amount` and `value`.
- **IDs** are `col_`, `fld_`, `st_` or, in `takes`, `tak_`, followed by lowercase letters, digits and underscores. At most 64 characters in all.
- **Collection names and plurals** start with a lowercase letter and go on with lowercase letters, digits and single
  underscores. Reserved are `sys`, `core` and all that start with `sys_`. A name, not a plural, may start with the key of a plugin
  and a dot. The key has lowercase letters, digits and hyphens, and starts with a letter. `sys` and `core` are reserved
  there too: only a target may name a collection of the core, such as `core.member`.
- **Names of fields and states, actions and events** start with a lowercase letter and go on with letters and digits.
- **A name** has at most 40 characters, without the key.
- **Reserved field names:** `id`, `version`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, and `workspace`, `workspaceId` and
  `editVersion`, which would be stored under a name that the framework uses. Also `expectedEditVersion`, which each action that
  changes a record accepts (S-022).
- **Reserved for every name:** what each JavaScript object already has, such as `constructor`, `toString` and `valueOf`, and
  `prototype`. Otherwise a required field of that name would count as filled in. The
  options of an `enum` are values, not names, so nothing is reserved there.
- **An option** holds no zero character and no broken one, and a letter with an accent is written as one character (NFC). Otherwise two
  options could look the same and be different.
- **Depth:** at most 20 levels of lists and objects inside each other. More gives `schema.invalid_json`. No valid file needs more.
- **Titles, targets, `extends` and `require`** hold names written by the rules above.
- **An index** is a list of 1 to 8 names.
- **No list has an entry twice:** not `options`, `from`, `require`, `effects`, an index, or the list of indexes.

**A field** needs `id`, `name` and `type`. It may have `personal` and, except `number` and `state`, `required` and `default`. A
default must be a valid value of the field. A relation, a file, a component, blocks, formatted text and a `json` field have none.

**`number`** counts up by itself, such as the number of a ticket: in each workspace, a new record gets the next one, and nobody can send
or change it (S-022). A number that people type, such as a year, is an `integer` or a `decimal`.

**`personal`** is true or false, and says whether the field holds data about a person (TRU-07). It has no default: a field without it is
valid here, is treated as personal everywhere, and gives a warning when the files are merged (S-021.7).

| Type                                               | Settings besides these                                                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| string                                             | `max`: 1 to 512, by default 512. `unique`                                                                                                                                 |
| integer                                            | `min` and `max`: whole numbers in the safe range of JavaScript, `min` not above `max`. `unique`                                                                           |
| decimal                                            | Needs `precision`, all digits: 1 to 38, and `scale`, those after the point: 0 to `precision`. `unique`                                                                    |
| enum                                               | Needs `options`: at least one, each 1 to 64 characters. `unique`                                                                                                          |
| relation                                           | Needs `target`: one collection, or a list of them (S-068). `onDelete`: `restrict`, the default, `unlink` or `cascade`; not `unlink` if required. `many` (S-054). `unique` |
| state                                              | Needs `initial`, `states` (at least one) and `transitions`                                                                                                                |
| file                                               | Needs `kinds`. `many`, `maxSize`, `sizes`, `public` (S-058)                                                                                                               |
| json                                               | Needs `form`: its parts and their types (S-070)                                                                                                                           |
| component                                          | Needs `component`, the name of one (S-064)                                                                                                                                |
| blocks                                             | Needs `components`, a list of names. `max` (S-064)                                                                                                                        |
| richText                                           | Needs `parts`, such as `heading`, `list`, `link` or `bold`. `components` for blocks inside the text (S-064)                                                               |
| number, bigint, date, time, datetime               | `unique`                                                                                                                                                                  |
| text, float, boolean, money, zonedDatetime, period | None                                                                                                                                                                      |

- **A state** needs `id`, `name` and `category`: `new`, `active`, `waiting`, `done` or `canceled`. It may have `effects`:
  `live`, `locked`, `archived`.
- **A transition** needs `action`, `from` (at least one) and `to`. It may have `require`, names of fields, and
  `event`, the word for what happened, such as `closed`. Without it, the transition has no event of its own.
- **An append-only collection** has no state field and no relation with `unlink`: each would change a record.

A release reads its own format and the one before it. Format 1 is the first. The number rises only when a file that was valid
would be refused or mean something else, so a new optional key or field type does not raise it.

No limit on the number of files, and no speed target. Reading needs no sign-in: whoever can change the files of the app can
change its schema.

## Both databases

No difference: the same files are accepted and refused for both, and nothing here reads or writes a database.

## Not included

- Whether files fit together: targets, IDs and names used twice, and the fields that `title`, `indexes`, `require` and `takes` name.
- Rewriting files to a newer format. There is no older one yet.
- The other field types of DAT-16: `secret`. The same goes for relations
  with data of their own, and for trees. No decision says yet how a file describes them.
- The schema files of plugins, which are read by the same rules when all files are combined.
- The class `special` of TRU-07, for data such as health, and the way from a collection to the person it is about. Until a file can say so,
  such a field is `personal`.
- Fields that only the code of their owner may write. There are none, so `managed` is an unknown key (DAT-46, ADR 3).
- One action that moves several state fields at once.
- Labels, guards and permissions of states and transitions.
- Changing the files, as the schema builder will, making new IDs, and keeping a schema in a database (DAT-43).
- Fields that a workspace adds (DAT-14).

## Open questions

None.
