# RFC 46: Types from the schema

Status: accepted

Date: 2026-12-23

Story: none. DEV-05 asks for it

Decisions used: DAT-04 (Agreed); DEV-05 (Recommended)

## Summary

The framework writes the names of an app's collections, and later their fields, into one file for TypeScript. From then on, `ctx.data("custmer")` is an error in the editor, and not only when the action runs. No app has to change its code, and an app without the file works as before.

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
ctx.data("custmer")
Argument of type '"custmer"' is not assignable to parameter of type '"core.member" | "customer" | "ticket"'.
```

After the second step, this does not compile either, because a ticket has no field `subjekt`:

```ts
await ctx.data("ticket").update(id, { subjekt: "Printer on fire" }, { version });
```

## Rules

### Names

1. `Registry` is an empty interface in `contracts`, which `sdk` passes on. An app adds its collections to it with `declare module "@scope/sdk"`, as a plugin does with `Capabilities`.
2. As long as `Registry` is empty, `ctx.data` takes every text, as today.
3. Otherwise it takes only the names in `Registry`: in an action, in a before hook and in an inside hook.
4. `sdk` gives the type `CollectionName`. Code that has a name in a variable uses it, because a `string` does not compile once `Registry` has a name.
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
14. In development, `runApp` calls `writeTypes` once at each start, before `prepareApp`. So the types are new also when a later step finds a mistake in an action, which is when they are needed most. A problem in the model is reported by `prepareApp` alone. A problem of rule 12 is a warning, and the app starts. In production and in `test`, nothing is written. `runApp` reads the mode from `APP__CORE__ENVIRONMENT`, because this setting can come from nowhere else (RFC 26 rule 27).

### Fields

15. In place of `unknown`, a collection has an `Entry` with four parts: `record`, what `get` gives; `create` and `update`, what these two take; and `numbers`, the names that `add` takes. A collection whose entry is `unknown` works as after the first step.
16. The type of a value is that of `Kinds` for the type of the field. An `enum` has its options and a `state` its states, each as one text. A relation has `string`, one to several records `readonly string[]`. In `create` and `update`, a `decimal` can also be a `Decimal`, and a `money` a `Money` (RFC 24 rule 23). A `file` is `unknown` in `record` and missing in the other parts, until files have a design.
17. In `record`, each field is there. It can be `null` if it is not `required`, but not if it is a `state`, a `number` or a relation to several records. A field that the code may not read is there too, because reading it throws and never gives nothing (RFC 24). One case differs from the type: between `migrate expand` and `migrate contract`, a record from before a field became `required` can still have `null` there (RFC 24 rule 22). The guide says so.
18. With `select`, `get` gives only the fields that were named, with `id` and `version`. Another name does not compile.
19. In `create`, a field is needed if it is `required` and has no default. Every other one can be left out, and be `null` if it is not `required`. In `update`, each can be left out. A `state` and a `number` are in neither.
20. `numbers` has the fields of the types `integer`, `bigint` and `decimal` (RFC 24 rule 24). If there are none, it is `never`, and then `add` takes no value at all. Its type has to say so: made from `never` alone, it would be an object that allows every name.
21. For an append-only collection, `update` and `numbers` are `never`. For `core.member`, `create` is `never` as well, and `record` is `RecordValues`, because its fields are not in the model.

## Types

```ts
// contracts, and through it sdk
export interface Registry {}
export type CollectionName = keyof Registry extends never ? string : keyof Registry & string;
export type ReadAccess = <N extends CollectionName>(collection: N) => ReadOf<N>; // step 1: ReadCollection
export type DataAccess = <N extends CollectionName>(collection: N) => CollectionOf<N>; // step 1: Collection

// step 2
export interface Entry {
  readonly record: object;
  readonly create: object;
  readonly update: object;
  readonly numbers: string;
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

| Rules    | Cases                                                                                                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | Compiled with an empty `Registry` and with three names: a right name, a wrong one, a `string`, a `CollectionName`, `core.member`; in an action and in both kinds of hook                                                                                                                  |
| 6, 7     | The text of the help desk, written out, also with a collection of a plugin, and without any. The files in another order: the same text                                                                                                                                                    |
| 8 to 12  | A second call writes nothing. A collection that was removed is gone. A mistake in a schema file: the old file stays. An action that throws when it is loaded does not run. A link as the folder, and one as the file                                                                      |
| 13, 14   | A plugin's `ticket` with a field of the app. Development with a mistake in an action: the file is new. Production and `test`: no folder. A folder without the right to write: a warning, and the app runs                                                                                 |
| 15 to 21 | For each type of field, a value that compiles is saved by the real `data`, and what `get` gives fits its type. A wrong field, option and `select`, a missing required field, a `state`, a `number`, and `add` on a `float`: each does not compile. An option with quotes and a line break |

Tried with TypeScript 7.0.2 and the packages as they are, with the types above in `contracts` and `sdk`:

- With an empty `Registry`, all packages compile unchanged.
- With names alone, the five wrong uses of rules 3 and 4 were refused, and nothing else. With `".types"` in place of `".types/**/*"` in `tsconfig.json`, none was, and no message said why: TypeScript passes over folders that begin with a dot.
- With fields, 15 wrong uses were refused, and none of the right ones. The first form of rule 20 let two of them through.
- The files of 500 collections with 20 fields each were written in 36 ms. An app with 200 actions was checked in 0.6 s with them, and in 0.5 s without.

Not tried: a collection from a real plugin, reading 500 schema files, and an editor itself. What an editor asks, the language server, gave the message of the example.

## Changes to other RFCs

- **RFC 20:** `writeTypes` and rule 14 for `runApp`. **RFC 24:** the types of `ReadAccess` and `DataAccess`.
- **RFC 26:** `tsconfig.json` of a new app has the two entries of the example under `include`.
- The page on types, SDK, errors and documentation says one file for each collection, and that plugins add to `Registry`. It changes in a PR of its own.

## Not decided here

- **Other names that code writes:** those in `writes`, `id(…)`, `target(…)`, `allow(…)` and `ctx.run(…)`. A wrong one is refused at the start or when it runs, as today.
- **Types for the code of a plugin** by itself. It takes every text, as today.
- **Questions** (`where`, `sort`), types for a client outside (DEV-07), and fields that a workspace adds (DAT-14): with their designs.
- **A command** that calls `writeTypes`, for CI: with the command line.

## Changes

None yet.
