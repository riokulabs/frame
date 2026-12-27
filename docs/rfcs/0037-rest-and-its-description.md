# RFC 37: REST and its description

Status: accepted

Stories: S-043.1 to S-043.6, except S-043.2.4, S-043.4.5 and S-043.6.6. S-022, "over REST"; S-070.3.3

Decisions used: BEH-01, CON-01 to CON-07, CON-16, CON-17, DAT-11, DAT-19, DAT-20

Decisions added or changed: none

## Summary

`rest` is a plugin and an edge (RFC 36). It gives each action one address by fixed rules, and each collection the addresses to read it. Nobody writes a route. From the same data it makes the **description**, a document of OpenAPI, and what it takes and gives is never anything else. A file in the app holds what other programs rely on, and `check` fails when a change would break one of them.

## Example

An app with the collection `ticket` and the action `ticket.close` enables `rest`. It has written nothing for it. Web closes a ticket:

```
POST /w/acme/api/v1/tickets/0197f0c2-0000-7000-8000-000000000005/close HTTP/1.1
Authorization: Bearer ...
If-Match: "7"
Idempotency-Key: "k1"
Content-Type: application/json

{ "resolution": "Replaced the cable" }

HTTP/1.1 200 OK
ETag: "8"

{ "id": "0197f0c2-0000-7000-8000-000000000005", "version": 8, "status": "closed" }
```

It asks for tickets, first with a simple question and then with one that has several parts:

```
GET /w/acme/api/v1/tickets?filter[status]=open&select=subject&sort=-createdAt&limit=50

QUERY /w/acme/api/v1/tickets
Content-Type: application/json

{ "where": { "or": [{ "field": "status", "op": "eq", "value": "open" },
                    { "field": "priority", "op": "eq", "value": "high" }] },
  "select": ["subject"] }
```

Both give a page of RFC 27:

```json
{
  "records": [{ "id": "0197f0c2-0000-7000-8000-000000000005", "version": 8, "subject": "Door" }],
  "more": true,
  "next": "9f2c81d4.k3Jx"
}
```

A developer renames `subject` to `title`. `check` fails:

```
api.breaking_change  ticket.create: the input "subject" is gone
                     ticket.read: the field "subject" is gone
Fix: Take the change back, or accept it with "api accept --allow-breaking".
```

## Rules

The name of a relation from the other side is a short one by [RFC 71](./0071-forms-in-code.md) rule 17, such as `lines`.

### Addresses

1. The address of the edge is `/api/v1`. The number is that of these rules, not of the app (CON-06).
2. A collection of the app has the address `/<plural>`, and one of a plugin `/<key>/<plural>` (CON-17). RFC 13 rule 43 keeps the two apart.
3. These are the addresses, for `ticket`:

   | Method and address                                               | What                                             |
   | ---------------------------------------------------------------- | ------------------------------------------------ |
   | `GET /tickets`                                                   | A simple question (rules 17 to 22)               |
   | `QUERY /tickets`, `POST /tickets/.query`                         | Any question (rules 23 to 25)                    |
   | `QUERY /tickets/.totals`, `POST /tickets/.totals`                | Totals (RFC 27)                                  |
   | `GET /tickets/{id}`                                              | One record (rule 26)                             |
   | `GET /tickets/{id}/.history`                                     | What happened to it (rules 44 to 47)             |
   | `POST /tickets`                                                  | `ticket.create`                                  |
   | `PATCH /tickets/{id}`, `DELETE /tickets/{id}`                    | `ticket.update`, `ticket.delete`                 |
   | `POST /tickets/{id}/<verb>`                                      | Any other action with a target                   |
   | `POST /tickets/<verb>`                                           | An action without one                            |
   | `POST /core/<name>/<verb>`                                       | An action of the core, such as `core.state.read` |
   | The address of an action with `/.try` behind it, with its method | A dry run (rule 15)                              |
   | `GET /openapi.json`, `GET /openapi-3.1.json`                     | The description (rules 27 to 34)                 |

   No name of a collection or action has a dot in it here, so `.query`, `.totals`, `.history`, `.try` and `openapi.json` never meet one. The part in the place of `{id}` is a verb if an action without a target has it, with any method, so `GET /tickets/import` gives 405. Otherwise it stands for an ID: a verb never has the form of one. If it is no ID, the answer is `data.not_found` with every method, before anything runs.
4. `HEAD` goes wherever `GET` does. An address that exists, with another method, gives `request.wrong_method` with 405, and `Allow` names those that it has.
5. Of the core collections, only the members have an address: `/core/members` (RFC 50 rule 14).
6. The setting `off` of `rest` lists actions, and `<collection>.read` for the reading of a collection. What stands there has no address, is not in the description, and is not named in `Allow`. An entry that is neither an action nor a collection stops the start with `api.unknown_name`. Otherwise a typing mistake would leave open what somebody wanted closed. `off` can only stand in `app.config.json` (RFC 10 rule 52): from another place it gives `settings.invalid_value`, because `check` would not notice that an address went away.
7. If `<collection>.read` is off, no question shows a value of it: `include`, a group, a measure of `.totals` and an order cannot go over a relation to it. That is `input.invalid`, as for a relation that is not there. A condition over it is still allowed. With many of them, somebody can find out a value. So `off` takes away addresses and protects no data: what somebody must not know belongs into a role, and the guide says so.

### Running an action

8. The body is the input of the action, as an object of JSON. The type is `application/json`, and for `PATCH` also `application/merge-patch+json` (RFC 7396), read in the same way: what is not named stays, and `null` empties a field. Anything else gives `request.invalid`. A request without a body has the input `{}`.

   A value with several parts, such as a `money`, has to be there with all of them. One with only `amount` is `input.invalid`, with both types. So nothing is ever joined with the parts that are there (S-070.3), and a complete value gives what the standard says. Where it would say something else, `application/merge-patch+json` gives `request.invalid`, which names the field and the other type: for a value with a `null` inside, such as a `period` without an end, and for `add` and `remove` of links.
9. The target comes from the address. If its field stands in the body too, that is `request.invalid`, which names it.
10. The rest of the input is passed on as it came. Nothing is dropped, converted or added, so `input.invalid` always comes from the action itself (RFC 14), after the right to it, and is the same as for code. What the edge finds by rules 8 to 13 comes before that, by itself, and is the same for everybody. So one answer names all mistakes of the input (S-043.3), but not one that the edge found together with one of the input: somebody without the right hears nothing about the input.
11. `If-Match` holds the version: one number in quotes, such as `"7"`. `W/"7"` counts as `"7"`: programs on the way that pack an answer change it so, and here it names a version and no bytes. `*`, a list, or a number that is not whole and from 1 gives `request.invalid`. So does the header for an action that takes no version. `version` in the body gives `request.invalid`, and the text names the header. `expectedEditVersion` stands in the body. Both of them together are refused by RFC 14 rule 43.
12. `Idempotency-Key` holds the repeat key, as a text in quotes, as its draft says, or without them. `"k1"` and `k1` are one key. It has the printable characters of ASCII. In quotes, a `\` stands before each `"` and `\`, and without them, neither these two nor a space may be there. Anything else, a single quote mark, an empty key and one of more than 190 characters give `request.invalid`. For a question and a dry run it has no effect.
13. A name behind the `?` gives `request.invalid` for every action.
14. The answer is the output, with 200, and 201 for `create`. For `output: {}` it is 204 without a body. If the output has `version` and the action has a target or is `create`, `ETag` has it in quotes. `create` also has `Location`, with the address of the new record as a path from the root, and with `/w/<name>` in front if the request had it. If the caller may not see the ID, both are missing. `ctx.linkTo` makes such a path, because an edge does not learn the workspace (RFC 36 rule 26).

    If `hidden` is true (RFC 23 rule 43), the output has `"hidden": true` as well, also for `output: {}`, which is then 200. So a program can tell "it worked, and you may not see it" from an answer that lacks something. No output may have a field with this name: `action.reserved_name` (RFC 14 rule 6).
15. With `/.try` it is a dry run, and the answer is that of RFC 23 rules 45 to 48, with 200. It is a part of the address and no header: a program on the way can lose a header, and then the action would run.
16. A failure goes through `ctx.failed`, so it has the form and status of RFC 36 rules 33 to 35. It says enough to help a person:
    - `input.invalid` has `faults`, each with `field` and `expected`, such as `{ "field": "priority", "expected": "one of these: \"low\", \"normal\", \"high\"" }`, and `more: true` if there are more than 20. They are those of RFC 14 and RFC 21, and never hold the value. `field` is what a program goes by, and `expected` is a text for a person: it completes "Expected: …", and never says what is wrong. For what has no form of its own:

      | Mistake                                          | `expected`                                    |
      | ------------------------------------------------ | --------------------------------------------- |
      | A value is missing                               | `a value`                                     |
      | `null` where it may not be                       | `a value that is not null`                    |
      | An empty text where it may not be                | `a text that is not empty`                    |
      | An empty list where it may not be                | `a list that is not empty`                    |
      | A name that is no field of the action            | `no field with this name`                     |
      | `expectedEditVersion` beside `version`           | `only one of version and expectedEditVersion` |
      | An input that is no object. `field` is then `""` | `an object with the fields of this action`    |
    - `data.version_conflict` has `current`, with the version of now and the fields that changed since (RFC 24 rule 13): `{ "version": 9, "changed": ["priority"] }`. It is there only if the record is the target of this request.

### A simple question

17. `GET /tickets` takes `filter`, `select`, `sort`, `limit`, `after`, `offset`, `count` and `strong`, with the meaning of RFC 27. `select` and `sort` are lists with a comma between the names. Another name gives `request.invalid`, which names it. So does one that stands twice, except with `in`, and an empty `select` or `sort`.
18. A filter is `filter[<field>]=<value>` for `eq`, or `filter[<field>][<op>]=<value>` with a comparison of RFC 21 rule 4. For `in`, it stands once for each value. For `isEmpty`, the value is `true` or `false`. There are at most 10 filters, and `in` counts as one. All have to fit.
19. A field here is one of the collection itself, also one that a plugin added. A condition over a relation, and one on a `money`, needs a document (rule 23).
20. The value is brought into its type: `true` and `false` for a `boolean`, `strong` too; a whole number without a `+`, a zero in front or a point for `integer`, `number`, `version`, `limit` and `offset`; a number of JSON for a `float`. Every other type is a text, which may be empty. If that does not work, it is `request.invalid`.
21. A field that is `personal` cannot stand in a filter: `request.invalid`, which says that a document has to be used. Addresses are kept in logs, also by programs on the way (S-043.6). A field without `personal` counts as personal (RFC 13 rule 65). What every record has, such as `id` and `createdAt`, does not, and neither does a `state` that does not say `personal`.
22. What RFC 27 refuses with `input.invalid` is `request.invalid` here, and `fields` has the names from the address, such as `filter[status]`. Other codes stay, such as `data.query_too_large` for a `limit` above 200. If `more` is true, the answer also has `Link`, made with `ctx.linkTo`, with `rel="next"`: the same address with `after`, and without `offset`.

### Any question

23. The body is a question of RFC 27 without `from`. `from` in it is `input.invalid`. What is no object of JSON gives `request.invalid`, and so does any name behind the `?`: everything stands in the body. This holds for `.totals` too.
24. `QUERY` (RFC 10008) and `POST` with `.query` give the same answer. The description names the second as the way for programs that do not know the first.
25. Nothing about a question is written to the log but the collection, the time and the number of comparisons (RFC 27 rule 45). For `route`, the edge gives the pattern of the address, such as `/api/v1/tickets/{id}`, and never the address.
26. `GET /tickets/{id}` takes `select` and `strong`, and any other name gives `request.invalid`. It asks for the one record with this ID, and the body is this record itself. If there is none, the answer is `data.not_found`. `ETag` has its version. Whoever wants related records too asks with a document, and takes the version from the record.

### The history of a record

44. `GET /tickets/{id}/.history` takes `limit` and `before`, and any other name or value gives `request.invalid`. The answer is the `HistoryPage` of RFC 25 for whoever asks. A record that is hidden, that is not there or that belongs to another workspace gives `data.not_found`, always the same. Somebody who may read the record but not its history hears `access.denied` (RFC 25 rule 48). If `more` is true, the answer has `Link` as in rule 22: the same address with `next` as its `before`.
45. If `<collection>.read` is off, its history has no address either.
46. The description has this address for each collection whose reading has one.
47. In the history, a link to a collection whose `<collection>.read` is off shows as unavailable (RFC 25 rule 33).

### The description

27. `describe`, a function of the edge, gets the actions and collections once at the start, and gives documents and the names of what it offers. Nothing in them comes from a record, a setting other than `off`, a role or a workspace. An action comes without `runsAs`, because that names a role. Its `permissions` stay: they name only rights to actions. So everybody gets the same bytes, and no code of the edge runs when somebody asks. A problem that `describe` gives is shown as every text of a plugin is: without a secret, on one line, and cut when it is long.
28. `http` answers for these documents, at the address of the edge and their name. After the checks of RFC 36 rule 12, the asker needs the right `core.description.read`. Without it, the answer is `access.denied`. It is a right like `core.state.read` (RFC 30 rule 42), but it counts in each workspace. `runtime` passes `http` the function that tests it.
29. With `core.allowOpenDescription` (RFC 31 rule 20), a `GET` for a document is answered right after step 4 of RFC 36 rule 12. Neither a sign-in nor the workspace is looked at, so an address with a workspace that does not exist gives the same.
30. `openapi.json` is OpenAPI 3.2. `openapi-3.1.json` is the same without `QUERY`, which 3.1 cannot describe, for tools that do not know 3.2.
31. It has every action that has an address, except those with `systemWorkspaceOnly`, and the reading of each collection. Each has its address, `summary`, input, output, headers, and for each status the codes that can come. `operationId` is the name of the action, and for reading `<collection>.read` with `.list`, `.query`, `.queryByPost`, `.totals`, `.totalsByPost`, `.one` or `.history` behind it. `servers` has `../v1`, so the address of the document says where the app is. A slash at its end would be wrong, because each path begins with one. The codes are those that this RFC, RFC 23 and RFC 36 name for such a request, from one table in `rest`. The text says that others can come.
32. An input has `additionalProperties: false`, and every limit of the field. An answer has neither: its text says that new fields can come. A limit there would make each larger `max` a change that breaks somebody.
33. The fields of an answer are never `required`, except `id` and `version` of a record, because an answer can leave out what somebody may not see. A relation is an ID, `{ "unavailable": true }`, or a record that `include` asked for.
34. The text of a value with several parts, such as a `money`, says that it is replaced as a whole.

### What other programs rely on

35. `api.json` in the folder of the app holds what was last accepted: the actions and collections of rule 27, and what each edge offers. It is plain data, sorted, and made by the command `api accept`. It belongs into Git. Without it, nothing is compared, and `check` gives the warning `api.not_accepted` if an edge describes something. If it is there and cannot be read, such as with the marks of a merge in Git or with another `form`, `check` fails with `api.unreadable`. `api accept` then writes nothing without `--allow-breaking`, because nobody can tell what changed.
36. `check` compares what is there with the file, and gives one `api.breaking_change` that names each of these:
    - an action or the reading of a collection that an edge no longer offers. A new name, plural or target field counts as gone and new, because the address or the body changes;
    - an input that is gone, has another type or a narrower limit, lacks an option, or no longer takes `null` or an empty text; one that is now required, also a new one; an action that now takes a version, or no longer does;
    - a field of an output or a record that is gone, has another type or a new option or state, or was always there and can now be empty;
    - a comparison or an order that a field no longer has, a state that is gone, and a field that became `personal` and could stand in a filter.
37. Everything else passes, and `check` says nothing about it. A changed role is not seen, and neither is a changed text.
38. `api accept` writes the file. If something of rule 36 is in it, it names that and writes nothing without `--allow-breaking`. `api describe` writes the description to standard output, and `--openapi 3.1` the other one. Both need no database.
39. `check` compares after the step that makes the catalog (RFC 20 rule 1). The app starts with a change that breaks somebody: `check` is there for a release, and a running app helps nobody by not starting.

### Filters in the description

40. Each comparison that rules 18 to 21 take in an address is a query parameter of its own, with its whole name, such as `filter[status]` or `filter[createdAt][gte]`. Its schema is that of a value of the field, and for `isEmpty` a `boolean`. A field that rule 19 or 21 keeps out of the address has none. It is not one parameter with the style `deepObject`: OpenAPI does not say what that does with a second level.
41. For `in`, the parameter is an array with `style: form` and `explode: true`, so it stands once for each value. `select` and `sort` are arrays with `explode: false`, so a comma stands between the names. Their items are an `enum` of the names that can stand there, for `sort` also with `-` in front.
42. In the document of rule 23, `where` has one schema for each collection. It refers to itself for conditions inside it, and to that of the other collection for a relation.
43. `rest` reads the name and the value of a parameter after decoding. So brackets can come as they are or as `%5B` and `%5D`, and the comma of `select` and `sort` as `%2C`. Clients made from a description differ in this.

## Tables and types

No tables.

```ts
// contracts. PluginCode gets:  describe?(about: Described): Description;
export interface DescribedField extends CatalogField {
  readonly personal: boolean; // absent in the model: true
  readonly compares: readonly string[]; // RFC 21 rule 4
  readonly sorts: boolean; // RFC 27 rule 8
}
export interface DescribedCollection {
  readonly name: string;
  readonly owner: string;
  readonly plural: string;
  readonly fields: Readonly<Record<string, DescribedField>>;
  readonly relations: Readonly<Record<string, { readonly collection: string; readonly single: boolean }>>;
}
export interface Described {
  readonly actions: readonly Omit<CatalogAction, "runsAs">[]; // rule 27
  readonly collections: readonly DescribedCollection[];
  readonly settings: Readonly<Record<string, unknown>>; // of this plugin, without secrets
}
export type Description =
  | {
      readonly ok: true;
      readonly offers: readonly string[]; // actions, and `<collection>.read`
      readonly documents: Readonly<Record<string, string>>; // name and JSON
      // Each address that it answers, such as "GET /api/v1/tickets/{id}". `offers` is its name in the list above, if it has one.
      readonly routes: readonly { readonly address: string; readonly offers?: string }[]; // in place of `routes` of RFC 36
    }
  | {
      readonly ok: false;
      readonly problems: readonly { readonly code: string; readonly message: string; readonly fix: string }[];
    };
// EdgeContext gets:
//   readonly described: Described;
//   linkTo(parts: readonly string[], query?: string): string; // a path below the address of this edge
//   failureOf(error: unknown): Failure | undefined; // of an error from `find`, `totals`, `json` or `bytes`
```

`runtime` makes `Described` from the catalog and the model. An `api.json` has `form: 1`, `actions`, `collections` and `offers` by the key of the edge.

```
packages/plugins/edge-rest/src/
  index.ts  answer.ts  address.ts  simple-question.ts  headers.ts
  describe/  describe.ts  schemas.ts  operations.ts
packages/core/runtime/src/api/
  api.ts  described.ts  compare.ts
```

## Errors

| Code                   | When                    | What to do                                                           |
| ---------------------- | ----------------------- | -------------------------------------------------------------------- |
| `request.invalid`      | Rules 8 to 13, 17 to 26 | The place is named, never the value                                  |
| `request.wrong_method` | Rule 4                  | Use one that `Allow` names. 405, a line of its own in RFC 36 rule 35 |
| `input.invalid`        | Rules 7, 10, 23         | The fields are named                                                 |
| `access.denied`        | Rule 28                 | Ask for a role with `core.description.read`                          |
| `api.unknown_name`     | Rule 6                  | Correct `off`. The closest name is suggested                         |
| `api.breaking_change`  | Rules 36 and 38         | Take the change back, or accept it                                   |
| `api.not_accepted`     | Rule 35                 | A warning: run `api accept`                                          |
| `api.unreadable`       | Rule 35                 | Take the file of one side from Git, then run `api accept`            |

## Security and tenancy

- **No back door:** `rest` can only call `run`, `dryRun`, `find` and `totals` of its context, for the asker and the workspace that `http` found. It decides nothing about rights.
- **The description** names fields that somebody may not read. That is why it needs a right of its own, and why it says nothing about who may do what.
- **Refused values** are in no answer: rules 20 to 22 name the place. Unknown names are repeated, cut to 100 characters.
- **Twice, and at the same time:** the version and the repeat key do the work, as for code. `PATCH` without a version gives `data.version_required`.
- **Logs on the way** see the address: the ID of a record, names of fields, and values that are not personal.

## Changes to other RFCs

They come with a small change of their own, after this one is accepted.

- RFC 6: `fields` in an address is called `select`, as in a question. `filter[status]` works only if the field is not personal.
- RFC 14 rule 6: `hidden` is reserved in `output`.
- RFC 23: `ActionFailure` gets `faults`, `more` and `current`. RFC 36 rule 33 passes them on.
- RFC 20: `check` has the step of rule 39. RFC 26: the commands `api describe` and `api accept`.
- RFC 22 and 30: the right `core.description.read`.
- RFC 36: `describe` in place of `routes`, `failureOf`, `linkTo`, the documents of rules 28 and 29 with the function that tests the right, and the line for 405.

## What we did not choose, and why

| Alternative                                           | Why not                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Joining the parts of a value in a merge patch         | The standard would add the currency that is there to `{ "amount": "5" }`. S-070.3 excludes that, and a refusal is safe where a guess is not |
| A header for the dry run, such as `Prefer`            | Shorter addresses. But if it is lost on the way, the action runs                                                                            |
| `X-HTTP-Method-Override: QUERY` on `POST /tickets`    | No address of its own. But if the header is lost, the question becomes a new ticket                                                         |
| A list that keeps an action off, in the action itself | It would stand beside the code. But actions of the model and of plugins have no file of the app                                             |
| Comparing two documents of OpenAPI                    | There are tools for it. But they know neither versions nor filters, and a new way to write the document would look like a change of the app |
| The description by a request to the plugin            | No `describe`. But code of the plugin would run for strangers with rule 29, and could give each a different one                             |
| 200 with the record after each change                 | One request less. But it reads more than was asked, and `output` says already what comes back                                               |

## Left out

- History, the trash, files, and long work with 202: each comes with its own design. `Deprecation`, `Sunset`, a hash of the description in each answer, and a client in TypeScript.
- That an answer is that of an earlier request with the same key (`repeated`). Its `ETag` can be old, and a change with that one gets `data.version_conflict`, so nothing is lost.
- `If-None-Match`. Every answer has `Cache-Control: no-store`.

## How to test it

Without a database, `rest` runs against a context of the test. One table for each of these:

| Rules    | Cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 to 7   | Each line of the table, for the app and for a plugin. Each with another method: 405 and `Allow`. An action and a reading that are off: 404, not in `Allow`, not in the description, and no `include`, group, measure or order over a relation to it. `/tickets/import` with `GET`, and `/tickets/abc` with each method. A wrong name in `off`                                                                                                                                                                                      |
| 8 to 16  | No body, a list, a wrong type; `PATCH` with both types, and an amount without its currency; a `period` without an end and `add` with both types; the target and `version` in the body, with a second mistake and without the right; `"5"` for a number; each wrong `If-Match`, and `W/"7"`; two mistakes in one input, each with what is expected; a version that is too old: the one of now; `create` by somebody who may not read; a key with and without quotes, of 190 and 191 characters; `hidden`; `/.try` never calls `run` |
| 17 to 22 | Each type with a right and a wrong value; `fliter`; `limit=abc`, 200 and 201; a name twice; 10 and 11 filters; `in` with a comma in a value; a personal field, one where nobody said, and a `state`; `Link` leads to the next page                                                                                                                                                                                                                                                                                                 |
| 44 to 47 | A page and the next one by its `Link`. `limit=0`, `limit=101`, `before=x` and `after=1`. An ID that is none, of nobody, of a hidden record and of another workspace: the same answer. The collection is off, and the one that a link points to: no address, also not in the description, and no ID. `ticket.read.history` in the description                                                                                                                                                                                       |
| 23 to 26 | Both ways give the same. `QUERY /tickets?limit=200` is refused. A question with a mail address: it is neither in the log nor in `route`. An ID that is none, of nobody, and of a hidden record: the same answer                                                                                                                                                                                                                                                                                                                    |
| 27 to 34 | The whole description of a small app is written out in a file. It holds no name of a role or setting. With `allowOpenDescription`, the same bytes for a workspace that exists and one that does not. The document is valid by the schema of OpenAPI. An address put together as the standard says, from `servers` and a path, is called and answers                                                                                                                                                                                |
| 40 to 43 | A field of each type with exactly its parameters, a personal one with none. `select`, `sort` and a filter with brackets and comma plain and encoded: the same answer. A condition with a relation and three levels is valid by the schema of `where`                                                                                                                                                                                                                                                                               |
| 35 to 39 | Each line of rule 36 alone fails, and each of rule 37 alone passes. `api accept` without `--allow-breaking` writes nothing. A file with `<<<<<<<` and one with `form: 2` fail                                                                                                                                                                                                                                                                                                                                                      |

With a database, once on each: the same action over REST and from code gives the same result or code, for each code that both can have. A client that a common tool makes for Python from `openapi-3.1.json` creates, lists and reads a ticket. It lists once with a comparison such as `filter[createdAt][gte]` and once with two values for `in`. This runs apart from `check`, because it needs the network.

**Tried so far:** `QUERY` with a body reaches the server from `node:http`, `fetch` of Node.js, `curl` and Python's `http.client`, on Node.js 26.15.

**Size of rule 40**, worked out for made-up collections with every kind of field, and none of them personal: about 100 parameters and 12 kB for 20 fields, 157 kB for 250 fields, and 630 kB for 50 collections with 20 fields each, or 13 kB compressed. Personal fields have none, so a real app has fewer.

**Not tried yet:** the client in another language (rule 30), a browser that sends `QUERY`, and programs on the way that do not know it.

## Changes

- 2026-12-23, rule 6: where `off` can stand. The folder has the name of the package.
- 2026-12-23, rules 27 and 36: `runsAs` is left out, and a state that is new or gone counts.
- 2026-12-23, rule 16: what `expected` says when a value is missing, `null` or empty, and for a name that is no field.
- 2026-12-23, rule 16: the example has the quotes that the server gives.
- 2026-12-23, rules 40 to 43: how filters, `select`, `sort` and `where` stand in the description. Nothing said it, and two ways would have given two clients.
- 2026-12-23, by RFC 50, rule 5: the address of the members.
- 2026-12-25, by RFC 58: `routes` says the method of each address and what stands behind it.
- 2026-12-26, rules 3, 31 and 44 to 47: the address of the history. RFC 25 left it to this RFC.
