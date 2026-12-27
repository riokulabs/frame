# RFC 13: Reading, checking and merging schema files

Status: accepted

Stories: S-020.1 to S-020.4, S-021.1 to S-021.7, without the fields that plugins add

Decisions used: DAT-03, DAT-04, DAT-05, DAT-16, DAT-42, DAT-44, DAT-45, BEH-18, CON-16, CON-17, DEV-01, FND-10, TRU-07

Decisions added or changed: none

## Summary

`readSchema` reads the folder `schema/` of an app or a plugin and gives one version with a hash, or every mistake. `mergeSchema` combines the version of the app with those of its plugins into the **model**, or
gives every clash. No code of a plugin runs. The format of a file is that of RFC 1 with the keys and limits of S-020, which are not repeated here. Where
RFC 1 and S-020 differ, S-020 counts.

## Example

```ts
const app = await readSchema("/srv/helpdesk");
const csat = await readSchema("/srv/helpdesk/node_modules/csat");
if (app.ok) {
  const merged = mergeSchema(app.version, [{ name: "csat", key: "csat", schema: ["csat.survey"], read: csat }]);
}
```

With one field copied from `ticket.json` to `customer.json`, there is no model:

```
error schema.duplicate_id
  fld_tk_sub is used twice: for "nickname" and for "subject".
  Where: schema/customer.json: fields[2].id
  Where: schema/ticket.json: fields[1].id
  Fix: give the newer one a new ID.
```

## Rules

### The folder

1. The files are those in the folder `schema`, at any depth, directly in the folder that `readSchema` gets.
2. If `schema` is absent or empty, reading succeeds with a version without files.
3. A file or folder whose name starts with a dot is passed over.
4. Anything else that is neither a folder nor a plain file ending in `.json`, in small letters, gives `schema.unexpected_file`. That holds for a link, a pipe, and `schema` itself when it is no folder.
5. What an entry is, is looked up without following a link, and before it is opened. Nothing behind a link is read.
6. A file or folder that cannot be opened or read gives `schema.unreadable_file`.
7. A file is named by its path from the given folder, with `/` between the parts: `schema/sales/ticket.json`.

### The content of a file

8. A file is read with the JSON reader of `contracts` (RFC 9 rule 49), with at most 20 levels. What is not UTF-8, not JSON or deeper gives `schema.invalid_json` with the line. Nothing of the text is shown.
9. A file whose content is no object gives one `schema.invalid_value`.
10. A name that stands more than once in one object gives one `schema.duplicate_key`, at its second place.
11. A file without `format` gives `schema.missing_key`. A `format` that is not the number 1 gives `schema.unsupported_format`.
12. A file with `extends` gives one `schema.invalid_value`: a file cannot add fields to another collection yet.
13. After a problem of rules 6, 8, 9, 11 or 12, or a `format` that stands twice, nothing else is reported for that file. Of rules 11 and 12, only the first is reported. The other files are still checked.

### Checking a file

14. The keys of each object, their values and their limits are those of S-020, and for `takes` those of RFC 40 rules 1 to 8. An unknown key gives `schema.unknown_key`, an absent one that is needed gives `schema.missing_key`, a value outside the limits gives `schema.invalid_value`.
15. Each key gives at most one problem, the first that applies of: it stands twice, it is unknown, its value is wrong. Nothing inside it is checked then. Two values that do not fit together
    give one problem, at the second of the two in this list: `min`, `max`; `precision`, `scale`; `required`, `onDelete`.
16. Of a field whose `type` is absent or wrong, only `id`, `name` and `type` are checked. If a setting of a field is wrong, its `default` is not checked.
17. A type that S-020 leaves out, such as `json`, gives `schema.invalid_value`, which says "not yet" and names the types there are.
18. These names give `schema.reserved_name` and not another code:
    - for a collection or a plural: `sys`, `core`, and what starts with `sys_`; for a collection also a name with the key `sys` or `core`
    - for a field: `restricted`, `moreHidden`, `id`, `version`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `workspace`, `workspaceId`, `editVersion`, `expectedEditVersion`
    - for an action: `create`, `read`, `update`, `delete`, `restore`, and the methods of a collection in code: `get`, `find`, `each`, `findOne`, `exists`, `count`, `sum`, `history`, `add`, `then`; for an event: `created`, `updated`, `deleted`, `restored`
    - for all of these and for a state: `constructor`, `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `prototype`, `toLocaleString`, `toString`, `valueOf`

    In the name of a plugin's collection, the part behind the dot is checked like a name of its own: `csat.constructor` and `csat.sys_log` are refused too.
19. Rule 18 does not hold for the options of an enum.
20. A number that is not finite, such as `1e999`, gives `schema.invalid_value`.
21. Lengths count Unicode characters.
22. An option holds no `\u0000` and no half of a surrogate pair, and equals its NFC form. Otherwise it gives `schema.invalid_value`.
23. A `default` has the form of a value of its type, which `checkValue` checks (the RFC on action definitions), and lies within `max`, `min` or `options`. In a `required` field, it is no empty text.
24. No entry stands twice in `options`, in an index, in the list of indexes, or in `from`, `require` or `effects`. An entry that does gives one `schema.invalid_value`.
25. `initial`, `to` or an entry of `from` that names no state of its field gives `schema.unknown_state`. That is all that is checked of them. A state whose own name is wrong
    counts as there, and if `states` is absent or no list, nothing here is checked.
26. Two states of one field with one ID or one name give `schema.duplicate_state`. If both are the same, there is one problem. As in rule 45, three of the same are one problem too, here and in rules 24 and 27.
27. Two transitions of one collection with the same `action` give `schema.duplicate_transition`, also in two state fields.
28. In an append-only collection, a state field, a relation with `unlink`, and `"extendable": true` each give `schema.invalid_value`. The place is `type`, `onDelete` or `extendable`.
29. One run reports all problems, sorted by file, comparing paths with `<`, and in a file by the order of the text. An absent key stands at the
    place of its object, before what is wrong inside it, and several of them are sorted with `<`. A mistake of a whole file has no `place`.

### The version

30. A version holds the content of each file as written, with its path. It is frozen: neither a file that changes nor a caller can change it.
31. The hash is `sha256:` and the SHA-256, in small hexadecimal digits, of the **plain form** of the list of all contents. The paths are not in it.
32. The plain form is JSON in UTF-8 without spaces, where the keys of each object are sorted with `<`, and texts and numbers are written as `JSON.stringify` writes them. In rule 31, the list is sorted by the plain form of its entries.

### Merging: what goes in

33. `mergeSchema` uses only its input. It reads no file and loads no code.
34. If a plugin's files could not be read without a problem, the outcome holds these problems, for all plugins, each with its plugin, and no others, and no warnings.
35. The manifest of a plugin lists the full names of its collections under `schema`. An absent list equals an empty one. It is a field that RFC 9 rule 39 allows.
36. A collection that stands only in the files or only in the list gives `schema.manifest_mismatch`. So does a `schema` that is no list of texts, or names one twice, once. A collection that is missing in the files stands at `plugin.manifest.json`, `schema[<n>]`. One
    that is missing in the list stands at its file, `name`. A wrong `schema` stands at `plugin.manifest.json`, `schema`.
37. The owner of a collection and its fields is `app` or the key of the plugin.
38. The name of a plugin's collection is its key, a dot and a name. Anything else in a plugin, and a name with a dot in the app, gives `schema.wrong_owner`.

### Merging: clashes

39. An ID counts together with its owner. An ID that one owner uses twice gives `schema.duplicate_id`, for collections, fields and states. Two states of one field are left to rule 26.
40. If the ID of a collection stands twice, that is reported, and the same IDs of fields and states inside these files are not. Neither are their names and plurals.
41. Two collections of one owner with one name but different IDs give `schema.duplicate_name`. So do two fields of one collection.
42. Two collections of one owner with one plural but different IDs give `schema.duplicate_name`.
43. A plural or a name of a collection of the app that equals the key of an enabled plugin gives `schema.duplicate_name`.
44. Two columns of one table with the same stored name (rules 58 to 61) give one `schema.duplicate_name` for each such name, unless rule 39 or 41 reports the same two fields.
45. Whatever stands more than twice gives one problem that names every place.

### Merging: what points to something

46. A `target` names a collection of the app, of an enabled plugin, or `core.member`. Otherwise it gives `schema.unknown_collection`. A name that clashes counts as there.
47. `title`, an index or `require` that names no field of its file gives `schema.unknown_field`. An index may also name `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy`.
48. A relation from a `global` to a `workspace` collection gives `schema.invalid_target`. `core.member` is a `workspace` collection.
49. A relation to a `global` collection with an `onDelete`, whichever, gives `schema.invalid_value` at `onDelete`.
50. An index that names a field of the type `text`, `money`, `period` or `zonedDatetime` gives `schema.invalid_value`. So does a `require` that names a `number` or a `state`. The place is that entry.

### Merging: sizes

51. A collection has at most 250 fields, and its fields weigh at most 65,000: a `string` 2,050, an `enum` or `state` 258, a `zonedDatetime` 300, any other 24. More gives `schema.collection_too_large`.
52. An index weighs at most 2,600: a `string` 2,052, an `enum` or `state` 260, any other entry 24. More gives `schema.index_too_large`.
53. A `state` field with more than 30 states gives the warning `schema.many_states`. A file in which a field has no `personal` gives one warning `schema.personal_not_set`, which names each such field, but none of the types `state` and `number`. Without the mark, these count as personal in the model too (rule 65).
54. Warnings are given with a model and with problems, in the order of rule 55.

### Merging: the outcome

55. One run reports all problems of rules 36 to 52 and 62, each at the first of its places. Those of the app stand first, then those of the plugins by package name, then by file and place as in rule 29, then by code, then by message with `<`. The places in one problem have the same order.
56. With any problem there is no model.
57. Neither the order of the plugins nor that of the files changes the outcome.

### Names in the database

58. A table has the name of its collection. The dot after a plugin's key becomes two underscores: `csat__survey`. A hyphen in the key stays, because every name is quoted (DAT-45).
59. A column has the name of its field, where each capital letter becomes an underscore and the small letter: `answeredAt` gives `answered_at`, `customerURL` gives `customer_u_r_l`.
60. A relation adds `_id`. A `money` has two columns, with `_amount` and `_currency`; a `period` two, with `_start` and `_end`; a `zonedDatetime` three, with `_local`, `_zone` and `_utc`.
61. The columns of the framework are `workspace_id`, `id`, `version`, `edit_version`, `created_at`, `created_by`, `updated_at` and `updated_by`.
62. A table or column with more than 63 characters gives `schema.name_too_long`. There is one problem for a collection and one for a field, which names the longest of its columns.
63. `tableName` and `columnNames` give these names, and nothing else calculates them.

### The model

64. It holds each setting that has a default: `mode` `normal`; `extendable` true, for append-only false; `max` of a `string` 512; `onDelete` `restrict`, except for a relation to a global collection; `required` and `unique` false; `indexes`, `effects`
    and `require` empty.
65. `title`, `default`, `event`, `personal`, and `min` and `max` of an `integer` are absent when no file has them. Whoever reads the model treats a field without `personal` as personal.
66. It names collections, fields and states by owner and ID, never by name.
67. `pointedAtBy` lists each relation that points to the collection, sorted by the name of its collection, then as its fields stand.
68. Collections are sorted by name with `<`. Fields, states, transitions, options and indexes stand as in the file.
69. `core` holds `core.member`, with the ID `col_member` and the one field `name` (RFC 50 rule 3). It does not count among `collections`.
70. The hash is made as in rule 31 from the plain form of the model without `hash`. No path, package name or version of a plugin is in the model.
71. The model is frozen. With a plugin, the app's collections and fields are the same as without it, except for `pointedAtBy`.

### Where it lives

72. Everything here is in `schema`. It needs no package from outside.
73. Every text in a problem follows RFC 8 rules 38 and 39. A path follows them part by part.

### A model from a file

74. `checkModel` takes a model and further collections as plain data, such as from a migration (RFC 18). It gives both, frozen, or all problems. It trusts nothing in them.
75. They have exactly the form of the types below. What is refused in a schema file or while merging is refused here too, and rules 64 to 70 hold. A further collection can point to one of the model, but not the other way round. Its target may also be missing: the app can remove a collection to which one of a disabled plugin points. `pointedAtBy` of a further collection lists only relations of further collections, and that of one in the model only relations in the model. Rule 43 does not look at the plugins of further collections, because they are not enabled.
76. A problem has only `place`, the path in the value.

### Relations to several records, and files

77. A relation may have `many`, true or false (S-054). False is the same as absent, and the model then has no `many`. So neither the model nor its hash changes.
78. With `"many": true`, each of these gives `schema.invalid_value` at its own key: `"required": true`, `"unique": true`, and `onDelete` with `cascade`. Rule 15 gives one problem for each.
79. A field of the type `file` needs `kinds`, and may have `many`, `maxSize`, `sizes`, `public`, `required` and `personal` (S-058). `default` and `unique` are unknown keys there.
80. `kinds` has at least one entry, all from the list in S-058 and none twice. An entry that is no such kind gives `schema.invalid_value`, which names the list.
81. `maxSize` is a whole number of MB from 1 to 5,000, by default 100.
82. `sizes` is a list of 1 to 20 objects, each with `name`, `width` and `height` and nothing else. A name follows S-020 for names of fields, and none comes twice. `width` and `height` are whole numbers from 1 to 10,000.
83. The pictures are `jpg`, `png`, `gif`, `webp` and `avif`. `sizes` without one of them in `kinds` gives `schema.invalid_value` at `sizes`.
84. `"public": true` without `sizes`, or with a kind that is no picture, gives `schema.invalid_value` at `public`.
85. With `many`, a file field cannot be `required`: that gives `schema.invalid_value` at `required`, as in rule 78. A transition can ask for at least one file (rule 86).
86. `title` or an index that names a relation with `many` or a file gives `schema.invalid_value` at that entry. `require` of a transition may name both.
87. Neither has a column in the table of its collection, so rules 58 to 62 say nothing about it, and `columnNames` gives an empty list. Each counts as one field in rule 51 and weighs nothing.
88. `pointedAtBy` lists a relation with `many` like any other.
89. Until a release can store them, it refuses `"many": true` and the type `file` with `schema.invalid_value`, which says "not yet", as in rule 17.
90. A relation of a plugin's own collection to one of another owner (the app, another plugin or the core, such as `core.member`) may have `restrict` only if the app says so in `app.config.json`: `"mayHold": { "@example/csat": ["ticket"] }`, in the form of `mayWrite` (RFC 14 rules 55 and 56). Without it, `schema.needs_yes` stands at `onDelete`, also when `onDelete` is absent, because `restrict` is the default. Otherwise a plugin could keep the app from deleting its own tickets. A name in `mayHold` that is no collection gives `schema.unknown_collection` there. `PluginSchema` gets the list as `mayHold`.

    A record that is deleted together with a ticket could hold the ticket as well. A collection **goes along** with each collection to which it has a relation with `cascade`, and with all that this one goes along with. If a collection of a plugin goes along with one of another owner, the same yes for that one is needed for two things:
    - a relation of any plugin with `restrict` to a collection that goes along. An example is `csat.hold` to `csat.survey`, where a survey is deleted with its ticket. The yes is that of the plugin with this relation, and `schema.needs_yes` stands at its `onDelete`.
    - a state with the effect `locked` in a collection that goes along, because a locked record cannot be deleted (RFC 25 rule 6). `schema.needs_yes` stands at that effect.

    Each error names the collection for which the yes is missing, and the way to it. The app itself needs none.

## Tables and types

No tables. In `schema`:

```ts
export interface SchemaProblem {
  readonly code: SchemaCode;
  readonly message: string;
  readonly where: readonly Place[];
  readonly fix: string;
}
export interface Place {
  readonly plugin?: string; // its package name
  readonly file?: string;
  readonly place?: string;
}
export interface SchemaVersion {
  readonly hash: string;
  readonly files: readonly { readonly file: string; readonly content: Json }[];
}
export type ReadOutcome =
  | { readonly ok: true; readonly version: SchemaVersion }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] };
export interface SchemaSource {
  read(): Promise<ReadOutcome>; // DAT-42; readSchema is the one for files
}
export interface PluginSchema {
  readonly name: string;
  readonly key: string;
  readonly schema: unknown; // as the manifest has it
  readonly mayHold?: readonly string[]; // rule 90
  readonly read: ReadOutcome;
}
export type MergeOutcome = { readonly warnings: readonly SchemaProblem[] } & (
  | { readonly ok: true; readonly model: Model }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] }
);

export function readSchema(folder: string): Promise<ReadOutcome>;
export function mergeSchema(app: SchemaVersion, plugins: readonly PluginSchema[]): MergeOutcome;
export type CheckOutcome =
  | { readonly ok: true; readonly model: Model; readonly further: readonly Collection[] }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] };
export function checkModel(model: unknown, further: unknown): CheckOutcome;
export function tableName(collection: Collection): string;
export function columnNames(field: Field): readonly string[];
```

`SchemaCode` is the union of the codes under "Errors". `Json` is that of RFC 8. The model:

```ts
export interface Ref {
  readonly owner: string; // "app", "core" or a plugin's key
  readonly id: string;
}
export interface FieldRef {
  readonly collection: Ref;
  readonly field: Ref;
}
export interface Model {
  readonly format: 1;
  readonly hash: string;
  readonly collections: readonly Collection[];
  readonly core: readonly CoreCollection[];
}
export interface CoreCollection extends Collection {
  readonly owner: "core";
}
export interface Collection extends Ref {
  readonly name: string;
  readonly plural: string;
  readonly scope: "workspace" | "global";
  readonly mode: "normal" | "append-only";
  readonly extendable: boolean;
  readonly title?: Ref;
  readonly fields: readonly Field[];
  readonly indexes: readonly (readonly IndexPart[])[];
  readonly pointedAtBy: readonly FieldRef[];
}
export type IndexPart = { readonly field: Ref } | { readonly system: SystemField };
export type SystemField = "id" | "version" | "createdAt" | "createdBy" | "updatedAt" | "updatedBy";

interface Base extends Ref {
  readonly name: string;
  readonly personal?: boolean; // absent: nobody decided
}
interface Unique {
  readonly unique: boolean;
}
interface Settable extends Base {
  readonly required: boolean;
}
interface Value<T> extends Settable {
  readonly default?: T;
}
export type Field =
  | (Value<string> & Unique & { readonly type: "string"; readonly max: number })
  | (Value<string> & { readonly type: "text" })
  | (Value<number> & Unique & { readonly type: "integer"; readonly min?: number; readonly max?: number })
  | (Value<string> & Unique & { readonly type: "decimal"; readonly precision: number; readonly scale: number })
  | (Value<string> & Unique & { readonly type: "bigint" | "date" | "time" | "datetime" })
  | (Value<number> & { readonly type: "float" })
  | (Value<boolean> & { readonly type: "boolean" })
  | (Value<string> & Unique & { readonly type: "enum"; readonly options: readonly string[] })
  | (Value<Readonly<Record<string, string | null>>> & { readonly type: "money" | "zonedDatetime" | "period" })
  | (Settable &
      Unique & { readonly type: "relation"; readonly target: Ref } & (
        | { readonly global: false; readonly onDelete: "restrict" | "unlink" | "cascade" }
        | { readonly global: true }
      ))
  | (Base & { readonly type: "relation"; readonly many: true; readonly target: Ref } & (
        | { readonly global: false; readonly onDelete: "restrict" | "unlink" }
        | { readonly global: true }
      ))
  | (Settable & {
      readonly type: "file";
      readonly kinds: readonly FileKind[]; // the list of S-058
      readonly many: boolean;
      readonly maxSize: number; // MB
      readonly sizes: readonly { readonly name: string; readonly width: number; readonly height: number }[];
      readonly public: boolean;
    })
  | (Base & Unique & { readonly type: "number" })
  | (Base & {
      readonly type: "state";
      readonly initial: Ref;
      readonly states: readonly State[];
      readonly transitions: readonly Transition[];
    });
export interface State {
  readonly id: string;
  readonly name: string;
  readonly category: "new" | "active" | "waiting" | "done" | "canceled";
  readonly effects: readonly ("live" | "locked" | "archived")[];
}
export interface Transition {
  readonly action: string;
  readonly from: readonly Ref[];
  readonly to: Ref;
  readonly require: readonly Ref[];
  readonly event?: string;
}
```

## Errors

A place is written with a dot before a key that the format knows, `[<n>]` for an entry of a list, counted from 0, and `["<key>"]` for an unknown key: `fields[7].states[0].name`, `fields[1]["requird"]`. In the table, `F` is a field such as `fields[7]`. A problem with several parts names the place of each of them.

| Code                          | What is wrong                                                          | `where`                                                                                                       | `fix`                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `schema.unexpected_file`      | The path, and what it is                                               | The path alone                                                                                                | Rename it, or move it out of `schema`                                                                               |
| `schema.unreadable_file`      | The path, and the code of the system, such as `EACCES`                 | The path alone                                                                                                | Allow reading it                                                                                                    |
| `schema.invalid_json`         | The line, and the reason: not UTF-8, not JSON, more than 20 levels     | The file alone                                                                                                | Repair that line                                                                                                    |
| `schema.duplicate_key`        | The key, and how often it stands there                                 | The key, once                                                                                                 | Keep one                                                                                                            |
| `schema.unsupported_format`   | The format, and those that can be read                                 | `format`                                                                                                      | Write one of these, or update the framework                                                                         |
| `schema.unknown_key`          | The key, and those that may stand there                                | The key                                                                                                       | Take it out, or correct it                                                                                          |
| `schema.missing_key`          | The key, and the values that it may have                               | The object that lacks it. For the outer one, the file alone                                                   | Add it                                                                                                              |
| `schema.invalid_value`        | The value, and what is allowed there                                   | The value; rules 15, 28, 49 and 50 say which. With rule 24, each entry that is the same                       | Write one of these                                                                                                  |
| `schema.reserved_name`        | The name, and who uses it: the framework or JavaScript                 | The name                                                                                                      | Choose another name                                                                                                 |
| `schema.unknown_state`        | The name, and the states of the field                                  | `F.initial`, or the entry of `from` or `to`                                                                   | Write one of these                                                                                                  |
| `schema.duplicate_state`      | The ID or name                                                         | `F.states[<n>].id` or `.name` of each. If both are the same, `F.states[<n>]`                                  | Give one of them another ID or name                                                                                 |
| `schema.duplicate_transition` | The action                                                             | `F.transitions[<n>].action` of each                                                                           | Give one of them another action                                                                                     |
| `schema.wrong_owner`          | The collection, and whose name it would be                             | `name`                                                                                                        | In a plugin: start with its key. In the app: write a name without a dot                                             |
| `schema.manifest_mismatch`    | The collection, and where it is missing: files or manifest             | Rule 36                                                                                                       | If the plugin is yours, write in the manifest what the code has, or the other way round. Otherwise tell its author. |
| `schema.duplicate_id`         | The ID, and the name at each place                                     | `id` of each                                                                                                  | Give the newer one a new ID. In a plugin: tell its author                                                           |
| `schema.duplicate_name`       | The name, and what clashes: name, plural, address or column            | `name` or `plural` of each, for a column `F.name`. With the key of a plugin: also that plugin, without a file | Rename one                                                                                                          |
| `schema.unknown_collection`   | The target, and the collections there are                              | `F.target`                                                                                                    | Write one of these, or enable the plugin that brings it                                                             |
| `schema.needs_yes`            | The plugin, and the collection whose records it would hold             | `F.onDelete`                                                                                                  | Write `cascade` or `unlink`, or the line for `mayHold`                                                              |
| `schema.unknown_field`        | The name, and the fields of the file                                   | The entry that names it                                                                                       | Write one of these                                                                                                  |
| `schema.invalid_target`       | Both collections and their scopes                                      | `F.target`                                                                                                    | Give both one scope, or turn the relation around                                                                    |
| `schema.collection_too_large` | Its fields, their weight, and the limits                               | The file alone                                                                                                | Use `text`, or a second collection                                                                                  |
| `schema.index_too_large`      | Its weight and the limit                                               | `indexes[<n>]`                                                                                                | Take a `string` or `enum` out of the index                                                                          |
| `schema.name_too_long`        | The stored name and its length                                         | `name`, for a column `F.name`                                                                                 | Choose a shorter name                                                                                               |
| `schema.many_states`          | Their number. A warning                                                | `F.states`                                                                                                    | Make some of them a field of their own                                                                              |
| `schema.personal_not_set`     | The fields, and that each is treated as personal until then. A warning | Each such `F`, also more than 20                                                                              | Write `"personal": true` or `false` for each. In a plugin: tell its author                                          |

A list in a message shows at most 20 entries, then "and N more". A value is shown in its safe form.

## Security and tenancy

- **Who may do this:** whoever can change the files of the app. No request reaches it.
- **A plugin's files are read before anyone trusts it.** Rules 5, 33 and 73 keep them from reaching other files, running code or writing lines of their own into an error. A very large file is not refused.
- **Data about people:** a forgotten `personal` counts as personal, so erasing a person's data does not pass over it (TRU-07).
- **Workspaces:** rule 48 keeps global data from pointing into one of them.
- **Two at once, a repeat, a crash:** nothing is written. If files change while they are read, the version may hold a mix.

## What we did not choose, and why

| Alternative                                   | Why not                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------- |
| Names in the model instead of IDs             | Each rename would change every place that points there                        |
| A limit on the number of `string` fields only | `enum` fields fill a row too: 250 of them nearly do                           |
| A column as wide as `max`                     | More strings would fit in an index, but changing `max` would change the table |
| `customerURL` as `customer_url`               | Nicer, but `customerUrl` would get the same column                            |

## How to test it

Expected results are written by hand and compared whole. Only reading needs a temporary folder. Each criterion is tested as written, and besides:

| Rules        | Test                                                                                                                                                                                                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 7       | A link to a file, to a folder, and as `schema`. A pipe: the run ends                                                                                                                                                                                                                                                |
| 8 to 29      | One table, a line for each rule and each limit of S-020. `format` twice. A file with only `format`. A state with a wrong name that `initial` names: one problem                                                                                                                                                     |
| 31, 32       | Generated input: other names, spaces and key order give one hash                                                                                                                                                                                                                                                    |
| 39 to 50     | One case for each rule. A copied file, unchanged and with another name: one problem                                                                                                                                                                                                                                 |
| 51, 52       | The largest that pass, and one more. Once `database` exists, the largest are created and filled on both databases                                                                                                                                                                                                   |
| 53, 65       | Three fields without `personal` in one file: one warning, and the model holds neither true nor false                                                                                                                                                                                                                |
| 57, 64 to 71 | The model of the example written out whole, for every order of three plugins                                                                                                                                                                                                                                        |
| 77 to 89     | `many` false and absent: one hash. `required`, `unique` and `cascade` beside `many`, all three in one run. Each limit of a file field at its edge and one beyond. `public` with `svg`, and without `sizes`. A file and a relation with `many` in `title`, in an index and in `require`. `pointedAtBy` of the target |
| 59           | Generated names: two different ones never give one column                                                                                                                                                                                                                                                           |

## Left out

- Fields that a plugin adds to another collection, and with them `schema.closed_collection`, `required_addition`, `invalid_addition` and `too_many_fields`. They wait for the test of FND-13.
- The first name of a renamed collection or field, which its table or column keeps. Rules 58 to 60 give the names of something new.
- Who calls `mergeSchema`, and the command that shows the result.

## Changes

- 2026-12-23: rules 74 to 76, `checkModel`. A migration keeps a model in a file, and whoever writes that file could put anything into it (RFC 18 rule 31).
- 2026-12-23, rule 75: what `pointedAtBy` lists when there are further collections, and that rule 43 leaves them out. Found while building it.
- 2026-12-23: rules 77 to 89, relations to several records (S-054) and files (S-058). How they are stored, and what a migration does with them, follows as an addition to RFC 17 and 18, before a release takes them.
- 2026-12-23, rule 85: `many` and `required` do not go together for files either. S-058.1 decides it, so that links and files follow one rule.
- 2026-12-23, by RFC 25: rule 90. S-021 left it open for the design of deleting.
- 2026-12-23, rule 90: the yes is also needed for what goes along with a record of somebody else. A plugin could keep a ticket through a second collection of its own.
- 2026-12-23, the fix of `schema.manifest_mismatch` speaks to the author too.
- 2026-12-23, rule 53: no warning for `state` and `number`. Nobody writes the name of a person there, and the warning hid the fields that matter.
- 2026-12-23, by RFC 27: `restricted` is reserved in rule 18. An answer lists there which fields were left out.
- 2026-12-23, by RFC 40: `takes`, in rule 14.
- 2026-12-23, by RFC 50, rule 69: `core.member` has the form of a collection, with a name.
- 2026-12-25, by RFC 58, rule 18: a transition cannot have the name of a method of `data.<collection>`, because code takes it there.
- 2026-12-26, by RFC 25 rule 47, rule 18: `history` is such a method too.
- 2026-12-26, by RFC 67: `moreHidden` is reserved in rule 18. An answer names there the fields with links that the reader may not see.
- 2026-12-26, by [RFC 71](./0071-forms-in-code.md): new forms in code. What it says wins over this page until its slices are built.
