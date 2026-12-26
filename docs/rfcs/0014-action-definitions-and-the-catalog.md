# RFC 14: Action definitions and the catalog

Status: accepted

Stories: S-022.1 to S-022.4

Decisions used: BEH-01, BEH-18, BEH-19, DAT-08, DAT-16, DAT-39, AIN-02, CON-03, CON-16, DEV-01, FND-05, FND-10, FND-17, TRU-09

Decisions added or changed: none

## Summary

`makeCatalog` takes the model (RFC 13) and the definitions of each author. It gives a catalog, or every problem at once. The result also checks input and tells the risk. No action runs here:
that is RFC 3. Where the example of RFC 3 defines an action in another way, this RFC counts.

## Example

```ts
export const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message") },
  writes: ["message"],
  calls: ["ticket.wait"],
  emits: ["ticket.replied"],
  risk: ({ input }) => (input.internal ? "low" : "risky"),
  async run(ctx, input) {
    // RFC 3
  },
});
```

With `"ticket.mood"` under `writes`, there is no catalog, and the developer reads:

```
error action.unknown_write
  ticket.reply says that it writes ticket.mood, which does not exist.
  Where: app: ticket.reply: writes[1]
  Fix: write the name of a collection or of one of its fields.
```

In `app.config.json`, the app says that a plugin may write a collection that is not its own:

```json
{ "app": "helpdesk", "plugins": ["@example/csat"], "mayWrite": { "@example/csat": ["ticket"] } }
```

## Rules

### Definitions

1. An author is `app`, the key of a plugin, or `core` for the actions of the framework itself. Each comes with a list of definitions. Where the list comes from is not decided here.
2. `defineAction` and the helpers only return data. They check nothing and never throw.
3. A definition is a plain object (RFC 8 rule 50). It needs `name`, `summary`, `input`, `output`, `risk` and `run`, and may have `writes`, `calls`, `emits`, `runsAs` and `rounds` (RFC 34). An entry that is
   `undefined` counts as absent. An entry with a getter is refused, and the getter does not run. That holds for every object and list inside, except `run` and `risk`.
4. A name is split at its last dot: collection, then verb. The verb follows S-020 for names of fields. A collection without a dot belongs to the app, one with a dot to the plugin before the dot. `core.<word>` stands in the place of a collection for an action of the author `core`, also where there is no such collection, such as `core.role` in `core.role.give`.
5. `summary` is a text with at least one character that is not a space.
6. Names in `input` and `output` follow S-020 for names of fields, but `id`, and in `output` also `version`, are allowed. `version` and `expectedEditVersion` in `input`, and `hidden` in `output`, give `action.reserved_name`.
7. An input field has a type of S-020 except `number`, `state`, `relation` and `file`, with its settings except `unique` and `personal`, or is an ID. It may have `required` and `default`, an ID only `required`. A default is a valid value, and
   not empty if the field is required.
8. An output field may also be a `number`, or a `state`, whose setting `field` is a collection, a dot and a state field. It has no default. `output: {}` means that nothing is returned.
9. At most one input field is the target. It is required, and its collection is the one in the action's name.
10. `writes`, `calls` and `emits` are lists of texts. The catalog holds each entry once, sorted with `<`.
11. An app's own role has a name without a dot. A plugin's role is its key, a dot and a word.
12. The catalog holds a frozen copy. A later change to a definition has no effect. It is frozen at every depth, except `run` and `risk`.

### Actions that follow from the model

13. They exist for the collections of the app and of plugins, not of the core. Only `core.member` has an `update`, of the author `core` (RFC 50 rule 10).

    | Action                        | Input                                                                    | Output                                                     | Writes                                 |
    | ----------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- | -------------------------------------- |
    | `create`                      | Each field except `number` and `state`                                   | `id`, `version`                                            | The collection                         |
    | `update`, not if append-only  | Target `id`; the fields of `create`, none required, none with a default  | `id`, `version`                                            | Each of these fields                   |
    | `delete`, not if append-only  | Target `id`                                                              | `id`                                                       | The collection                         |
    | `restore`, not if append-only | Target `id`                                                              | `id`, `version`                                            | The collection                         |
    | Each transition               | Target `id`; the fields in `require`, none required, none with a default | `id`, `version`, and the state under the name of its field | The state field and those in `require` |

14. A relation is an input field that is an ID. In `create`, a field with a default may be left out, also if it is required.
15. A transition emits the collection's name, a dot and its `event`, or nothing. The others emit nothing here: `created`, `updated`, `deleted` and `restored` belong to RFC 7.
16. The summaries are "Create a record of ticket", "Change a record of ticket", "Delete a record of ticket", "Restore a deleted record of ticket" and "Run close on a record of ticket".

### Problems

17. One run reports every mistake. A place gives one problem: the first in the table under "Errors" that applies. `action.invalid_definition` comes first, but only for a wrong form; where a rule or a line of that table names another code, that one is given.
    Nothing inside a wrong part is checked.
18. With a name that has a wrong form, a wrong owner or no collection, only the target and rule 24 are not checked.
19. An action exists for `calls` if any definition or the model has its name, even if that definition has mistakes. One of the author `core` never does (RFC 38 rule 11).
20. Several sources of one name, the model included, give one `action.duplicate_name`, which names all of them. It stands at the first definition. The model is named as `ticket (schema)`. A definition with a wrong owner is no source.
21. `create`, `read`, `update`, `delete` and `restore` are reserved in every collection. Where the model already gives that action, the code is `action.duplicate_name`.
22. A text in `writes` is a collection if one has that whole name, otherwise a field after the last dot.
23. Refused in `writes`: a state field, a `number`, a field that every record has, a field of an append-only collection, every collection of the core and its fields.
24. An action of a `global` collection does not write, call or emit anything of a `workspace` collection, and the reverse. A global action neither takes nor returns the ID of a workspace record: `action.invalid_definition`. The reverse is allowed.
25. An event is a collection of the same author, a dot and a word like a verb, but not `created`, `updated`, `deleted` or `restored`. The event of a transition is allowed.
26. An action of a plugin writes only collections of its own, and those that the app names for this plugin (rule 55). For anything else, each entry gives `action.write_not_allowed`, unless rule 22, 23 or 24
    refuses it. That covers a field and the whole collection alike, of the app and of another plugin. The app's own actions, and what follows from a delete (rule 32), need no such yes.

    A call needs it too. For each entry of `calls` that is an action of somebody else, the same yes is needed for each collection that this action creates, changes, deletes or restores by its own `writes` (rule 31), and that is not the plugin's own. Without it, the entry gives `action.write_not_allowed`, which names the called action and the collection. So an update of a plugin that begins to call `ticket.delete` is refused until the app says yes. What the called action calls in turn counts too if it is an action of the app, and so on through the actions of the app: these need no yes, so without this rule nobody would have given one. At an action of another plugin it ends: what that one writes itself still counts, as if it were called directly, and for what it calls, its author has the yes. The same holds for `writes` and `calls` of a hook of a plugin (RFC 23 rule 52).
27. An action may call itself, directly or in a circle. RFC 3 limits the depth.
28. Problems are sorted by author with `<`, then the place of the definition in its list, then the entry in the order of rule 3, unknown ones last with `<`, then the place inside. A problem of several stands at the first.
29. With any problem there is no catalog.

### The catalog

30. It is plain data, sorted by name with `<`. It is the same for every order of the authors.
31. `creates`, `changes` and `deletes` say what `writes` means. A whole collection: all three, but never its state. An append-only one: only `creates`. `create`: only `creates`. `delete`: only `deletes`. A field: only `changes`.
32. A collection in `deletes` adds each collection that points to it with `cascade`, and so on, also in a circle. Each field that points to one of them with `unlink` is added to `changes`.
33. `permissions` holds the action's own name, then its `calls`. Each list of rules 31 to 33 holds a name once, sorted with `<`; here the own name stays first. What it writes needs no other.
34. `systemWorkspaceOnly` is true for every action of a `global` collection, and for no other.
35. `takesVersion` is true for `update`, `delete`, transitions, and an own action that has a target and writes its collection or a field of it. Never for an append-only collection. It is true as well for the action of the core that replaces a token, which has no target (RFC 39 rule 17).

### Fields in the catalog

59. `required` means that the caller has to give the value, or that an output always has it. With a default, or where rule 13 makes a field optional, it is false. In an output of rule 13, it is true.
60. `notEmpty` is true for a `text` or `string` that the model or the definition requires, also when it has a default, and for the fields of a transition. In an output, `notEmpty` and `nullable` are false.
61. `settings` has only these, for actions from the model and from code alike: `max`, `min`, `precision`, `scale` and `options` of the type, with what S-020 sets when nothing is written; `default` where rule 40
    fills it in; `collection` of an ID, and `target: true` of the target; `field` of a state, and `states`, the names of all its states in the order of the model. The output `version` is an `integer` with `{}`.

### Checking input

36. `checkInput` finds the action by an own entry. Without one it gives `action.unknown`, also for `constructor`.
37. The input is a plain object without getters. Anything else is one fault without a field. An entry that is `undefined` counts as absent, everywhere in it.
38. Known fields are checked in the order of the definition, then unknown names in the order of `Object.keys`. The check stops at the 21st fault. It names 20 and sets `more`. `version` and
    `expectedEditVersion` of rule 43 come between the two.
39. A field gives one fault, a value with parts one for each part.
40. A field that is absent gets its default in `create` and in own actions. In `update` and transitions it stays absent: a default would overwrite what the record holds.
41. In `create` and `update`, `null` passes for a field that the model does not require: `nullable` in the catalog. Everywhere else it is refused.
42. An empty `text` or `string` is refused if the field is required, in the model or in the definition, and in transitions. Otherwise it passes.
43. If `takesVersion`, `version` or `expectedEditVersion` may come, a safe integer from 1. Both at once give one fault, for `expectedEditVersion`. They stand in `seen`, not in `values`. In any other action they are unknown fields.
44. Values are passed on unchanged, copied with their parts. Each entry is read once. That holds for a default too: each answer
    gets a copy of its own, so that code which changes its input changes nothing for the next request.

### Forms of values

45. A value has exactly this form. S-020 uses the same check for defaults.

    | Type           | Form                                                                                                                                                                                                                                                                                                           |
    | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | string, text   | Text without `\u0000`, without half a surrogate pair, and with at most 30 marks (`\p{M}`) in a row. `string`: at most `max` Unicode characters. `text`: at most 1,000,000 bytes in UTF-8. Both are counted in the form NFC                                                                                     |
    | integer, float | A number. `integer`: `Number.isSafeInteger`, from `min` to `max`. `float`: finite. `-0` passes in both                                                                                                                                                                                                         |
    | bigint         | Text: `0`, or an optional `-` and digits that do not start with 0. From -2^63 to 2^63 - 1                                                                                                                                                                                                                      |
    | decimal        | Text: optional `-`, `0` or digits that do not start with 0, then optionally a point and 1 to `scale` digits (with scale 0 no point). At most `precision` - `scale` digits before the point, where a lone `0` counts as none. No negative zero                                                                  |
    | money          | `{ amount, currency }`: a decimal with precision 19 and scale 4, and three letters A to Z                                                                                                                                                                                                                      |
    | boolean        | `true` or `false`                                                                                                                                                                                                                                                                                              |
    | enum           | Exactly one of the options. An option is in the form NFC, so a value that is not is refused                                                                                                                                                                                                                    |
    | date           | `YYYY-MM-DD`, a day that exists, years 1000 to 9999                                                                                                                                                                                                                                                            |
    | time           | `HH:MM:SS`, to `23:59:59`                                                                                                                                                                                                                                                                                      |
    | datetime       | A date, `T`, a time, optionally a point and 1 to 3 digits, `Z`                                                                                                                                                                                                                                                 |
    | zonedDatetime  | `{ local, zone }`: a date, `T` and a time; the date from 1000-01-02 to 9999-12-30, so that its moment in UTC has a year of four digits in every zone; a name that starts with a letter and that both `Intl.DateTimeFormat` and `Temporal` accept. It may differ in capitals, and a newer Node.js may know more |
    | period         | `{ start, end }`: both named, each a datetime. `end` is `null`, or later than `start` when both are compared as moments, not as text                                                                                                                                                                           |
    | ID             | 8, 4, 4, 4 and 12 hexadecimal digits in small letters, with `-` between. It is of version 7 (DAT-08): the third group starts with `7`, the fourth with `8`, `9`, `a` or `b`                                                                                                                                    |

46. The parts of a value are its own entries. An unknown part is one fault for the field, which does not name the part: it belongs to a refused value.
47. Whether an ID exists, and whether a local time exists on that day, is not checked here.

### Risk

48. `riskOf` checks the input first. With a fault it gives that, and no level.
49. A function gets `{ input }`, a deep frozen copy of `values`. Reading a name from `input` that the action does not have there throws, and so does any name but `input` from the object around it: `(input) => input.name` forgets the braces. The action is then forbidden, and not `low` by mistake. The input of `run` is made in the same way (RFC 23 rule 54). It is called once for each question.
50. `forbidden` is the answer if it throws, or gives anything but the three levels. A promise is such a thing. If it fails later, nothing happens. `failed` is then true, and no text of the error is passed on. `failed` is for the log, which names the
    action. It never reaches the caller.
51. In a `global` collection, `low` becomes `risky`, whether written or worked out.
52. `create`, `update`, `restore` and transitions are `low`, `delete` is `risky`. Rule 51 comes after this.
53. The catalog shows a function as `"by input"`.

### Where it lives

54. In `contracts`: the types below, `defineAction` and the helpers. In `schema`: `checkValue`. The type `Model` is that of RFC 13. In `actions`: `makeCatalog`. None needs a package from outside.

### What the app allows

55. In `app.config.json`, `mayWrite` is an object. Its names are package names (RFC 9 rule 11), and each value is a list of texts, none twice: the collections that this plugin may write. Another form gives `app.invalid_config`. As in `providers`, no name is `__proto__`,
    `constructor` or `prototype`, and it is looked up as an own entry.
56. A package that is not enabled has no effect there. The yes belongs to the package and not to its key: another package with the same key does not get it.
57. For an enabled plugin, a text that is no collection of the model gives `action.unknown_collection`, at `app.config.json: mayWrite["<package>"][<n>]`. These problems stand before those of the definitions of `app`.
58. Naming a collection that needs no yes, or that nobody may write, changes nothing.

### What keeps strangers and updates in bounds

62. The three conditions on a text are checked before it is brought into the form NFC. Putting a long run of marks in order takes minutes for 500 KB. With at most 30 in a row, checking and
    changing 1 MB took 0.16 seconds or less (Node.js 26).
63. `checkInput` and `riskOf` do not know who asks. Whoever calls them for somebody checks the right to the action first, and without it answers as for an action that this person may not run.
64. A yes covers creating, changing and deleting the records of that collection, and what is deleted or changed along with them (rule 32). It also holds for later versions of the plugin.

### What a problem names

65. `actions` holds the name of the action whose definition has the mistake, as it is written there. For `action.unknown_call` and `action.forbidden_call`, it is the caller alone; the other stands in the message.
    For several sources of one name, it is that name once. Without a usable name, and for a problem of `mayWrite`, it is empty. A name without a usable form is one that rule 4 refuses.

### Restoring

66. `restore` brings back a deleted record (S-049.3). `takesVersion` is false: nobody can change a record while it is deleted, and a second `restore` finds nothing to restore.
67. The catalog says what can come back with it: `restores` holds the collection, and each one that rule 32 adds for `delete`. `creates` and `deletes` are empty. `changes` holds the fields with `unlink` that rule 32 names, because those links come back too. For every other action, `restores` is empty.
68. A whole collection under `writes` of an own action does not include restoring. Such an action has `ticket.restore` under `calls`.

### Several links or files in one field

69. A relation with `many` and a file field are input fields of `create`, `update` and of a transition that requires them. An action from code has no such field yet. It calls `update`.
70. In the catalog, a relation with `many` has the type `id` with `many: true` and `collection` in `settings`. A file field has the type `file`, with `kinds`, `maxSize` and `many`. The value of a file is an ID, that of a file which was sent before (S-058.2).
71. With `many`, `create` takes a list of IDs. `update` and a transition take one of two forms:
    - a list, which replaces the whole value
    - an object with `add`, `remove` or both, each a list of IDs, which changes only these
72. With `many`, a value gives one fault at most, at the field and not at an entry. If an entry is wrong, the message says where the first one stands, such as `add[1]`. A fault is: an entry that is no ID; an ID twice, in one list or in both; an object without `add` and `remove`; and an empty list as the whole value in a transition. `notEmpty` is then true. An empty `add` or `remove` is no fault.
73. `null` never passes with `many`. An empty list takes everything away.
74. `checkInput` does not count links or files, apart from the 10,000 IDs of [RFC 67](./0067-fields-with-several-links.md) rule 16, and does not ask for a `version` with a whole list. `data.too_many_links`, `file.too_many` and `data.version_required` come from saving. So does `input.invalid` for a `remove` that takes the last link or file, if the transition requires one.
75. Other fields that hold several things, such as blocks, take the same two forms. How one of them is moved is decided with them.

## Tables and types

No tables. In `contracts`:

```ts
export type Level = "low" | "risky" | "forbidden";
export interface Kinds {
  readonly string: string;
  readonly text: string;
  readonly integer: number;
  readonly float: number;
  readonly bigint: string;
  readonly decimal: string;
  readonly boolean: boolean;
  readonly enum: string;
  readonly date: string;
  readonly time: string;
  readonly datetime: string;
  readonly id: string;
  readonly number: number;
  readonly state: string;
  readonly money: { readonly amount: string; readonly currency: string };
  readonly zonedDatetime: { readonly local: string; readonly zone: string };
  readonly period: { readonly start: string; readonly end: string | null };
}
// `Filled`: the value is always there, because the field is required or has a default.
export interface Shape<K extends keyof Kinds = keyof Kinds, Filled extends boolean = boolean> {
  readonly type: K;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly filled?: Filled; // only for the compiler
}
export type Shapes = Readonly<Record<string, Shape>>;
export type Values<S extends Shapes> = {
  [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? N : never]: Kinds[S[N]["type"]];
} & { [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? never : N]?: Kinds[S[N]["type"]] };

export interface ActionContext {} // RFC 3 fills it
export interface ActionCode<I extends Shapes, O extends Shapes> {
  readonly summary: string;
  readonly input: I;
  readonly output: O;
  readonly writes?: readonly string[];
  readonly calls?: readonly string[];
  readonly emits?: readonly string[];
  readonly runsAs?: string;
  readonly risk: Level | ((of: { readonly input: Values<I> }) => Level);
  run(ctx: ActionContext, input: Values<I>): Promise<Values<O>>;
}
// What defineAction returns. `never` lets a list hold different actions.
export interface ActionDefinition extends Omit<ActionCode<Shapes, Shapes>, "risk" | "run"> {
  readonly name: string;
  readonly risk: Level | ((of: never) => Level);
  run(ctx: ActionContext, input: never): Promise<unknown>;
}
export declare function defineAction<const I extends Shapes, const O extends Shapes>(
  name: string,
  code: ActionCode<I, O>,
): ActionDefinition;

export interface CatalogField {
  readonly type: keyof Kinds | "file";
  readonly settings: Readonly<Record<string, unknown>>;
  readonly required: boolean; // the caller has to give it: rule 59
  readonly nullable: boolean; // null passes: rule 41
  readonly notEmpty: boolean; // an empty text is refused: rule 42
}
export interface CatalogAction {
  readonly name: string;
  readonly owner: string;
  readonly source: "collection" | "transition" | "code";
  readonly version: 1;
  readonly summary: string;
  readonly input: Readonly<Record<string, CatalogField>>;
  readonly output: Readonly<Record<string, CatalogField>>;
  readonly target?: string; // the name of the input field, such as "id"
  readonly takesVersion: boolean;
  readonly systemWorkspaceOnly: boolean;
  readonly runsAs?: string;
  readonly writes: readonly string[];
  readonly creates: readonly string[];
  readonly changes: readonly string[];
  readonly deletes: readonly string[];
  readonly restores: readonly string[]; // rule 67
  readonly calls: readonly string[];
  readonly emits: readonly string[];
  readonly rounds: Readonly<Record<string, Rounding>>; // RFC 34
  readonly permissions: readonly string[];
  readonly risk: Level | "by input";
  readonly secretOutput?: string; // only for the author `core`: the output field that is shown once (RFC 39 rule 32)
}
export type ActionCodeName =
  | "action.invalid_definition"
  | "action.wrong_owner"
  | "action.unknown_collection"
  | "action.duplicate_name"
  | "action.reserved_name"
  | "action.unknown_write"
  | "action.forbidden_write"
  | "action.unknown_call"
  | "action.write_not_allowed"
  | "action.forbidden_call"
  | "action.invalid_event";
export interface ActionProblem {
  readonly code: ActionCodeName;
  readonly actions: readonly string[]; // rule 65
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export interface Fault {
  readonly field?: string;
  readonly message: string;
}
export type Refusal =
  | { readonly ok: false; readonly code: "input.invalid"; readonly faults: readonly Fault[]; readonly more: boolean }
  | { readonly ok: false; readonly code: "action.unknown" };
export type Checked = {
  readonly ok: true;
  readonly values: Readonly<Record<string, unknown>>;
  readonly seen?: { readonly version: number } | { readonly expectedEditVersion: number };
};
export interface Actions {
  readonly catalog: readonly CatalogAction[];
  checkInput(name: string, input: unknown): Checked | Refusal;
  riskOf(
    name: string,
    input: unknown,
  ): { readonly ok: true; readonly level: Level; readonly failed: boolean } | Refusal;
}
```

The helpers are `string`, `text`, `integer`, `float`, `bigint`, `decimal`, `boolean`, `choice` (an `enum`), `date`, `time`, `datetime`, `money`, `zonedDatetime`, `period`, `id` and `target`, and `number` and `state` for outputs. `flag()`
is `boolean({ default: false })`. `settings` of a `Shape` holds what the helper was given; for an ID that is `collection`, and `target: true` for the target.

In `actions`:

```ts
export declare function makeCatalog(
  model: Model,
  authors: readonly {
    readonly owner: string;
    readonly package?: string;
    readonly definitions: readonly unknown[];
    readonly mayWrite?: readonly string[];
  }[],
):
  | { readonly ok: true; readonly actions: Actions }
  | { readonly ok: false; readonly problems: readonly ActionProblem[] };
```

In `schema`:

```ts
export interface ValueShape {
  readonly type: Exclude<keyof Kinds, "number" | "state">;
  readonly max?: number;
  readonly min?: number;
  readonly precision?: number;
  readonly scale?: number;
  readonly options?: readonly string[];
}
// `value` is a copy. A fault says what is expected and never shows the value.
export declare function checkValue(
  shape: ValueShape,
  value: unknown,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly faults: readonly string[] };
```

`checkValue` knows rules 45 and 46. Whether a value may be absent, `null` or empty is asked before it, by rules 40 to 42.

In `contracts`, `AppConfig` (RFC 9) gets `mayWrite?: Record<string, readonly string[]>`.

An `owner` that stands twice in `authors` is a mistake of the caller: `makeCatalog` throws.

## Errors

`A` is the action and `P` the author: `app`, or `csat (@example/csat)`. `where` is `P: A: <entry>`, such as `app: ticket.reply: writes[1]`. Inside an entry, a dot stands before a name that is known or has the
form of rule 6, and any other name stands as `["<name>"]`: `input.body`, `input.body.max`, `output["a b"]`. An absent entry stands at its own place. If several authors share a problem, each place names its own. Without a usable name, `A` is `actions[2]`, counted from 0. In this order for one place:

| Code                        | What is wrong                                                                                                                                                                          | `fix`                                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `action.invalid_definition` | The entry is absent, unknown or has a wrong form, or is an ID that rule 24 forbids                                                                                                     | What is expected there. For an unknown entry, the known ones                                                        |
| `action.wrong_owner`        | `A` belongs to another author, or `runsAs` names a role of another                                                                                                                     | Use a collection, or a role, of your own                                                                            |
| `action.unknown_collection` | No collection has this name: in `A`, in an ID, in a `state` output or in `mayWrite`. If a `state` output names a field that is no state field there, it is `action.invalid_definition` | The collections there are                                                                                           |
| `action.duplicate_name`     | `A` exists more than once: each source                                                                                                                                                 | Give the action another verb                                                                                        |
| `action.reserved_name`      | The verb names a right, or the field of the input or output belongs to the framework                                                                                                   | Choose another name                                                                                                 |
| `action.unknown_write`      | The collection or field does not exist                                                                                                                                                 | Write the name of a collection or of one of its fields                                                              |
| `action.forbidden_write`    | What of rule 23 or 24 applies                                                                                                                                                          | For a state: call its transition. Otherwise take it out                                                             |
| `action.write_not_allowed`  | The plugin, `A` and the collection, and what a yes allows by rule 64: this plugin, also in later versions, could create, change and delete all its records                             | If you want this, add the collection to `mayWrite["<package>"]` in `app.config.json`. Otherwise take the plugin out |
| `action.unknown_call`       | `A` and the action that does not exist                                                                                                                                                 | Correct the name, or define it                                                                                      |
| `action.forbidden_call`     | One is global and the other is not                                                                                                                                                     | Take it out                                                                                                         |
| `action.invalid_event`      | It belongs to another author, to the framework, or to the other side of rule 24, or has no such form                                                                                   | Use a collection of your own and a word of your own                                                                 |
| `input.invalid`             | For each fault, the field and what is expected                                                                                                                                         | Correct these fields                                                                                                |
| `action.unknown`            | No text: the caller knows the name that it gave                                                                                                                                        | None                                                                                                                |

A list of names in a text ends after 20 with "and N more".

## Security and tenancy

- **Text from outside in an error:** every text that is not written in this package, also `package` and `owner`, follows RFC 8 rules 38 to 40. An unknown input field is first cut to 100 characters. A summary stands in no error, but whoever shows it has to follow the same rules.
- **Never in an answer:** a refused value or a part of it, and the text of an error from a risk function.
- **Input comes from strangers.** The check follows no reference, goes one level into a value and stops at 21 faults. The size of a request is limited before (`http`). Rule 62 keeps a prepared text from stopping the server.
- **Who asks:** the level and the faults tell something about the action, so rule 63 comes first.
- **Definitions are trusted code** (FND-05). A risk function that never ends stops the process, and nothing here can prevent that. `run` is never called.
- **Twice, or two at once:** nothing is written. The same call gives the same answer, except where a risk function does not.
- **Rights:** by BEH-19 whoever may run an action may change what it writes. So a plugin that adds `ticket` to its `writes` in an update stops the app from loading until the app developer says yes (rule 26, TRU-09). The plugin's
  system role (`runsAs`, FND-20) needs a yes as well, which the RFC on access brings. This catches mistakes and surprises. It is no protection against a hostile plugin (FND-05).
- **Workspaces:** rule 34 is a mark. RFC 3 has to refuse.

## What we did not choose, and why

| Alternative                        | Why not                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------- |
| A library for checking input       | Error texts could hold values, and S-020 needs the same forms               |
| Defaults filled in everywhere      | Changing a subject would set the priority back                              |
| Changing text to NFC here          | S-022 promises unchanged values. `data` does it when it writes              |
| Offsets such as `+02:00`           | One moment would have several texts                                         |
| The yes in the plugin's settings   | These may come from the environment, where no reviewer sees a change        |
| Naming single fields in `mayWrite` | The list would grow with each update, and people then agree without reading |
| Checking in `defineAction`         | It would throw at the first mistake, while the file is loaded               |

## Left out

- Whether an action has to be held. Whoever decides that (RFC 3) looks at `deletes` and at the risk of its `calls` too, because an action with the level `low` may delete, and asks for the risk after the before hooks, which may change the input.
- Loading `actions/` of the app, and `actions` in a plugin: RFC 20.
- Fields that plugins add: they wait for the test of FND-13.
- The app's yes to a system role that a plugin uses (`runsAs`). The RFC on access brings it, before any action runs with such a role.
- Comparing what `run` returns with `output`. TypeScript lets more fields through.

## How to test it

| Criteria         | Rules                        | Test                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-022.1          | 13 to 16, 34                 | The whole catalog of `ticket`, `message` and the global `plan`, by hand                                                                                                                                                                                                                                                                                                                                                          |
| S-022.2          | 1 to 12, 17 to 21, 28, 29    | One case for each code, compared whole. Four mistakes in three definitions, in two orders. A getter that would write a file                                                                                                                                                                                                                                                                                                      |
| S-022.3          | 22 to 27, 30 to 35, 48 to 53 | `csat` writes `ticket`, with and without the app's yes, and in another plugin. The same plugin under another package name, and a yes for one that is not enabled. `ticket.status` with and without the yes: one `action.forbidden_write`. A `cascade` over three steps and in a circle, `unlink` behind it. A risk that throws, that is `async` and fails, that changes its input                                                |
| S-022.4          | 36 to 47                     | A table of good and bad values for each type. `update` with only `id`. A `money` with a default: the caller of the first answer changes the amount, and the second still has the default. A `text` and a `string` with 250,000 marks in a row: refused in less than a second. 200,000 unknown fields. No refused value in any answer. An ID of version 4, one of zeros only, and one of version 7 in capital letters are refused |
| S-049.3, S-054.2 | 66 to 75                     | `ticket.restore` with a `cascade` over three steps and an `unlink` behind it; none for an append-only collection, where `ticket.restore` stays reserved. `devices` as a list, as `add`, as `remove`, as both; the same ID twice in each way; `{}`; `null`; an empty list, also in a transition that requires the field; a list in `create` and an object there                                                                   |
| Types            |                              | The example. Wrong output, unknown field and `async` risk do not compile. A list of two different actions does                                                                                                                                                                                                                                                                                                                   |

## Changes

- 2026-12-23, by RFC 37: `hidden` is reserved in rule 6. An edge says with it that the caller may not see a part of the answer.
- 2026-12-22, rule 45: an ID has to be of version 7. The rule did not check the version, and S-022.4 and S-024 refuse any other.
- 2026-12-23: rules 66 to 75. `restore` (S-049.3) had no action, so no program could restore a record. A field with several links or files (S-054, S-058) needs a way to change only one of them.
- 2026-12-23, by RFC 20: where the lists of definitions come from. An author may have `places`, which stand in a problem in place of the owner.
- 2026-12-23, rules 72 and 74: no field for several links or files is required (S-054.1, S-058.1). Only a transition can ask for one.
- 2026-12-23, by RFC 23: the setting of an ID may have `asRole: true`, only in an action with `runsAs` (rule 13 there). It is no unknown key.
- 2026-12-23, rule 26: a call to an action of somebody else that writes needs the yes of `mayWrite`. An update could begin to delete tickets, and neither a question nor the lock file showed it.
- 2026-12-23, by RFC 24: rule 45 lets `{ "unavailable": true }` pass for a single relation of a `create`, an `update` or a transition. It counts as not given.
- 2026-12-23, by RFC 34: `rounds` in a definition and in the catalog.
- 2026-12-23, rule 26: a call counts through the actions of the app. A plugin could delete tickets by an action of the app that only calls `ticket.delete`.
- 2026-12-23, rule 49: a misspelled name in a function for the risk throws. It always gave `low`.
- 2026-12-23, rules 1, 4 and 19, `secretOutput`: actions of the framework itself, by RFC 38 and 39.
- 2026-12-23, by RFC 39, rule 35: an action on a token takes its version.
- 2026-12-23, by RFC 37, rule 61: a state says which states there are. Without that, nobody saw that a new one was added.
- 2026-12-23, by RFC 50, rule 13: the name of a member can be changed.
- 2026-12-24, rule 45: which dates and zones a `zonedDatetime` has. With an old short name such as `PST`, or a day at the very end, a value was accepted that could not be saved.
- 2026-12-26, by RFC 67, rule 74: a list with more than 10,000 IDs is refused before anything is looked up.
