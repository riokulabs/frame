# RFC 46: Types from the schema

Status: accepted

Date: 2026-12-23

Story: none. DEV-05 asks for it

Decisions used: DAT-04 (Agreed); DEV-05 (Recommended)

## Summary

The framework writes the names of an app's collections, and later their fields, into one file for TypeScript. From then on, `ctx.data.custmer` is an error in the editor, and not only when the action runs. An app without the file works as before, unless its `tsconfig.json` has `noUncheckedIndexedAccess` (rule 2). With it, only code changes that was not certain before: a name of a collection in a variable of the type `string` (rule 4), and in the second step a relation that may be hidden (rule 17).

It comes in two steps: names first (rules 1 to 14), fields second (rules 15 to 21).

## Example

`.types/app.d.ts`, written by the framework, after the first step:

```ts
// Written from the schema files. Do not edit it: the next start writes it again.
import "@scope/sdk";
declare module "@scope/sdk" {
  interface Registry {
    "core.member": unknown;
    customer: unknown;
    ticket: unknown;
  }
}
```

`tsconfig.json` of the app has `"include": ["**/*.ts", ".types/**/*"]`. Then the editor says about an action:

```
ctx.data.custmer
Property 'custmer' does not exist on type 'Data'. Did you mean 'customer'?
```

After the second step, this does not compile either, because a ticket has no field `subjekt`:

```ts
await ctx.data.ticket.update(id, { subjekt: "Printer on fire" }, { version });
```

## Rules

### Names

1. `Registry` is an empty interface in `contracts`, which `sdk` passes on. An app adds its collections to it with `declare module "@scope/sdk"`, as a plugin does with `Capabilities`.
2. A collection is a property of `ctx.data`, such as `ctx.data.ticket`, and `ctx.data["csat.survey"]` for one of a plugin. As long as `Registry` is empty, every name is one. With `noUncheckedIndexedAccess`, each could then be `undefined` for the compiler, so such an app needs the file, also in CI and after a fresh clone. `resolve`, the command `types` and each start in development write it.
3. Otherwise only the names in `Registry` are: in an action, in a before hook and in an inside hook.
4. `sdk` gives the type `CollectionName`. Code that has a name in a variable uses it, because a `string` does not compile once `Registry` has a name. If the name can be one of several, it says that any fields will do, `(ctx.data[name] as Collection).get(id)`, because the fields of each are different. In a before hook, a job or a route that only reads, the word is `as ReadCollection`. With `as Collection`, a `create` would compile there and throw when it runs.
5. This changes types alone. Nothing changes at run time: `ctx.data` tests the name as before, also in an app that nobody compiles.

### The file

6. `typesOf(model)` in `schema` gives the text. It has each collection of `model.collections` and of `model.core`, sorted by name with `<`. So `core.member` is there too.
7. Each name stands in the text as `JSON.stringify` writes it. The text depends on the model alone, and not on the order of the files.
8. `writeTypes(appFolder)` in `runtime` reads the model with `readModel` and writes the text to `.types/app.d.ts`. So it runs no code of the app or of a plugin.
9. It is one file for the whole app. With one for each collection, the file of a collection that is gone would stay and still allow its name.
10. If the model has a problem, the answer has the problems of `readModel`, and the file stays as it was.
11. If the file has this text already, nothing is written. Otherwise the text goes into a new file in the same folder, which then takes the name `app.d.ts`. So the file is always whole.
12. It makes `.types` if it is not there, with a `.gitignore` that holds `*`. If `.types` is there and is no real folder, such as a link, nothing is written: `app.types_not_written`. The same code comes when the system refuses to write.
13. Only an app writes to `Registry`, from the merged model. A plugin publishes no such file. If it brought its `ticket` and the app had added a field to it, TypeScript would refuse both.
14. In development, `runApp` calls `writeTypes` once at each start, after `prepareApp` and before anything is started. It does so also if `prepareApp` found problems, such as a mistake in an action: that is when the types are needed most. The mode is the one that `prepareApp` found (RFC 31 rule 4), wherever the word came from. So `prepareApp` gives it with its problems too, and nothing is written if it could not find one. A problem in the model was reported by `prepareApp` already and is not reported twice. A problem of rule 12 is a warning, and the app starts. In production, nothing is written. `test` counts as production (RFC 31 rule 1).

### Fields

15. In place of `unknown`, a collection has an `Entry` with these parts: `record`, what `get` gives; `create` and `update`, what these two take; `numbers`, the names that `add` takes; and `links`, where its relations lead (rule 18). A collection whose entry is `unknown` works as after the first step.
16. The type of a value is that of `Kinds` for the type of the field. An `enum` has its options and a `state` its states, each as one text. A relation to one record is `string | Unavailable` in all three parts, because `get` gives `{ "unavailable": true }` for one that the code may not see, and `update` takes that back (RFC 24 rule 57). A relation to several is `readonly string[]`: hidden ones are left out there, and `moreHidden` names the field ([RFC 67](./0067-fields-with-several-links.md)). In `update` it can also be an object with `add`, `remove` or both (RFC 14 rule 71). In `create` and `update`, a `decimal` can also be a `Decimal`, and a `money` a `Money` (RFC 24 rule 23). A `file` is `unknown` in `record` and missing in the other parts, until files have a design.
17. In `record`, each field of the schema is there, and what every record has (RFC 22 rule 9): `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy`. The two with a member can be `null`. A field of the schema can be `null` if it is not `required`, but not if it is a `state`, a `number` or a relation to several records. A field that the code may not read is there too, because reading it throws and never gives nothing (RFC 24). Two cases differ from the type while two releases run side by side, and the guide names both. A record from before a field became `required` can still have `null` there (RFC 24 rule 22). And a `state` can be one that only the newer release knows (RFC 24 rule 56).
18. With `select`, `get`, `find` and `each` give only what was named, with `id` and `version`. Any name in `record` can stand there. Another one does not compile. With `include`, these three and `findOne` give in place of a relation the record behind it or `Unavailable`, and `null` if the field can be empty. So its fields can be read once the code has asked for `unavailable`. A name that is no relation does not compile. For that, `links` says of each relation of RFC 21 rule 3 where it leads: the name of the collection, or a list with this name if there can be several records. A file that was written before has no `links`. Then any name can stand in `include`, and what comes back for it is `unknown`.
19. In `create`, a field is needed if it is `required` and has no default. Every other one can be left out, and be `null` if it is not `required`. `id` can be given too (RFC 24 rule 26). In `update`, each can be left out. A `state`, a `number` and the rest of what every record has are in neither.
20. `numbers` has the fields of the types `integer`, `bigint` and `decimal` (RFC 24 rule 24). If there are none, it is `never`, and then `add` takes no value at all. Its type has to say so: made from `never` alone, it would be an object that allows every name.
21. For an append-only collection, `update` and `numbers` are `never`. For `core.member`, `create` is `never` as well, and `record` has its `name` (RFC 50).

## Types

```ts
// contracts, and through it sdk
export interface Registry {}
export type CollectionName = keyof Registry extends never ? string : keyof Registry & string;
// While `Registry` is empty, both are { readonly [name: string]: … } with a collection without fields.
export type ReadData = { readonly [N in CollectionName]: ReadOf<N> };
export type Data = { readonly [N in CollectionName]: CollectionOf<N> };

// step 2
export interface Entry {
  readonly record: object;
  readonly create: object;
  readonly update: object;
  readonly numbers: string;
  readonly links?: object;
}
export interface Unavailable {
  readonly unavailable: true;
}
// `add` takes: [E["numbers"]] extends [never] ? never : { readonly [F in E["numbers"]]?: number | string }

// schema
export function typesOf(model: Model): string;

// runtime
export function writeTypes(appFolder: string): Promise<Prepared<{ readonly written: boolean }>>;
```

```
packages/core/contracts/src/data-access.ts
packages/core/schema/src/types/types-of.ts
packages/core/runtime/src/types/write-types.ts
```

## Errors

| Code                    | When    | What to do                                                 |
| ----------------------- | ------- | ---------------------------------------------------------- |
| `app.types_not_written` | Rule 12 | Remove what stands at `.types`, or let the app write there |

## Security and tenancy

- **It protects nothing.** Node.js runs a file with a wrong name all the same. What an action may do is decided when it runs, as before.
- **Names from outside:** a plugin chooses the names of its collections. RFC 13 allows only letters, digits, `_` and `.` there, and rule 7 holds as well. The options of an `enum` are free text, so for them rule 7 is what keeps text from becoming code.
- **A link** at `.types` could lead the text to a file elsewhere: rule 12. A link at `app.d.ts` is replaced, and what it leads to stays as it is.
- **Two starts at the same time** write the same text, each into a new file of its own.
- **Production** may have a folder that cannot be written to, and needs no types: rule 14.

## What we did not choose, and why

| Alternative                               | Why not                                                                                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types that TypeScript works out by itself | It needs the schema as code, and gets slow in large apps (DEV-05)                                                                                    |
| A file for each collection                | Rule 9. Old files have to be found and removed, and a break in between leaves half of them                                                           |
| A folder without a dot                    | TypeScript would find it without `include`. But it stands among the folders of the app, and somebody edits it                                        |
| The file goes into git                    | Nobody has to start the app first. But each change of the schema is there twice, and a branch that was merged can have a file that fits neither side |
| `prepareApp` writes it                    | It writes nothing (RFC 20 rule 52), and is also used for checks                                                                                      |

## How to test it

| Rules    | Cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | Compiled with an empty `Registry` and with three names: a right name, a wrong one, a `string`, a `CollectionName`, `core.member`; in an action and in both kinds of hook                                                                                                                                                                                                                                                                                                          |
| 6, 7     | The text of the help desk, written out, also with a collection of a plugin, and without any. The files in another order: the same text                                                                                                                                                                                                                                                                                                                                            |
| 8 to 12  | A second call writes nothing. A collection that was removed is gone. A mistake in a schema file: the old file stays. An action that throws when it is loaded does not run. A link as the folder, and one as the file                                                                                                                                                                                                                                                              |
| 13, 14   | A plugin's `ticket` with a field of the app. A new app as `create` makes it, with the word in `.env` alone, and one with it in the file of `APP_SETTINGS_FILE`: the file is written. The word as a variable, and the name of the database from another place: nothing is written. Development with a mistake in an action: the file is new. Production and `test`: no folder. A folder without the right to write: a warning, and the app runs                                    |
| 15 to 21 | For each type of field, a value that compiles is saved by the real `data`, and what `get` gives fits its type, also for a ticket whose customer is hidden. That mark given back in `update`, `createdAt` read and named in `select`, `id` in `create`, and `add` and `remove` of links: each compiles. A wrong field, option and `select`, a missing required field, a `state`, a `number`, and `add` on a `float`: each does not compile. An option with quotes and a line break |

Tried with TypeScript 7.0.2 and the packages as they are, with the types above in `contracts` and `sdk`:

- With an empty `Registry`, all packages compile unchanged.
- With names alone, the five wrong uses of rules 3 and 4 were refused, and nothing else. With `".types"` in place of `".types/**/*"` in `tsconfig.json`, none was, and no message said why: TypeScript passes over folders that begin with a dot.
- With fields, 19 wrong uses were refused, and none of the right ones. Among them was a relation handed on as an ID without asking whether it is hidden. The first form of rule 20 let two of them through.
- The files of 500 collections with 20 fields each were written in 36 ms. An app with 200 actions was checked in 0.6 s with them, and in 0.5 s without.

Not tried: a collection from a real plugin, reading 500 schema files, and an editor itself. What an editor asks, the language server, gave the message of the example.

## Changes to other RFCs

- **RFC 20:** `writeTypes`, rule 14 for `runApp`, and `mode?: AppMode` in both forms of `Prepared` for an app.
- **RFC 23 and 43:** the code of an author gets `Data` or `ReadData`. `DataAccess` and `ReadAccess`, functions that take the name, stay inside the framework. Older examples still show `ctx.data("ticket")`, which is `ctx.data.ticket` since [RFC 58](./0058-routes.md).
- **RFC 24:** the types of `ReadAccess` and `DataAccess`. Its example hands `ticket.customer` to `add`. From the second step on, it has to ask first whether that is a `string`.
- **RFC 26:** `tsconfig.json` of a new app has the two entries of the example under `include`.
- The page on types, SDK, errors and documentation says one file for each collection, and that plugins add to `Registry`. It changes in a PR of its own.
- 2026-12-26, by RFC 67, rule 16: `moreHidden`.

## Not decided here

- **Other names that code writes:** those in `writes`, `id(…)`, `target(…)`, `allow(…)` and `ctx.run(…)`. A wrong one is refused at the start or when it runs, as today.
- **Types for the code of a plugin** by itself. It takes every text, as today.
- **Questions** (`where`, `sort`), types for a client outside (DEV-07), and fields that a workspace adds (DAT-14): with their designs.

## Changes

- 2026-12-23, by RFC 50, rule 21: `core.member` has a field.
- 2026-12-24, "Not decided here": the commands that write the types are in RFC 26 rules 51 and 52.
- 2026-12-26, by RFC 27, rules 15 and 18: `links`, and what `include` gives. `findOne` has the types of the fields too.
- 2026-12-26, rule 18: the records of `find` and `each` have the types of the fields too. A misspelled field in a loop compiled.
- 2026-12-26, by [RFC 71](./0071-forms-in-code.md): new forms in code. What it says wins over this page until its slices are built.
