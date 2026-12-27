# RFC 79: What the asker may do, and data for another plugin

Status: accepted

Stories: S-025.2, S-042. The criteria for the rest come with the specs of the same change

Decisions used: AUT-02 (Agreed); FND-04, FND-20, EVO-15 (Recommended)

Decisions added or changed: none

## Summary

Two small doors for plugins.

**A plugin runs with its own role, and shows or saves things for people who may do less.** A plugin for drafts keeps a new price of a page. Who may see that price is decided by the roles of the app, and the plugin cannot ask. With `asker` it can: may whoever asks see these values, and may they save them? A job can ask that too, about whoever promised it.

**A plugin leaves data for another one,** such as a panel for an admin. It is only data, and gives no right.

## Example

```ts
export const show = route("GET /drafts/:draft", {
  params: { draft: id("drafts.draft") },
  runsAs: "drafts.system",
  async handle({ params, data, asker }) {
    const { page, values } = await data.drafts.draft.get(params.draft);
    const seen = await asker.canRead(page.in, page.id, values);
    if (!seen.ok) refuse("There is no such draft.");
    return { values: seen.values, restricted: seen.restricted };
  },
});

// Tom plans it for tomorrow with later(publishPlanned, { draft }, { after: "1 day" })
export const publishPlanned = job("drafts.publish-planned", {
  input: { draft: id("drafts.draft") },
  writes: ["@pages", "drafts.draft"],
  async run({ input, data, asker }) {
    const { page, values, base } = await data.drafts.draft.get(input.draft);
    const may = await asker.canSave(page.in, page.id, values);
    if (!may.ok) return; // Tom lost the right today
    await data[page.in].update(page.id, values, { version: base });
  },
});
```

Tom may read pages, but not their price. He gets `{ "values": { "title": "Winter sale" }, "restricted": ["price"] }`.

In NestJS, a guard decides before the handler and knows no fields. A library such as CASL can answer such questions, for rules that the app writes a second time for it.

And in the manifest of a plugin for deadlines, for an admin with the key `admin`:

```json
"adds": { "admin": { "for": "^1.0", "panels": [{ "title": "Deadline", "collection": "ticket", "fields": ["sla_due"] }] } }
```

## Rules

### Who the asker is

1. `asker` stands in the object that a route, an action, a hook, a job, a service and an edge get, in the app and in a plugin.
2. It is whoever began the request, also in code with `runsAs` and in code of a plugin, where `data` has the rights of a role.
3. In a job, it is whoever began the request that promised it. The row of each job keeps that, also of one that runs with a role, in the form of RFC 43 rule 13. A job that a job promises has the same one.
4. In a schedule, on an open route and on a signed one there is nobody. Then `asker.isThere` is `false`, and each question of this RFC has the answer no.
5. **The rights of now count,** also in a job that was promised a month ago. A member who is not active any more, a token that has ended, and a secret of it that no longer counts are nobody.
6. For an agent, both sides count, as everywhere (RFC 22 rule 31). For a token, its scope counts too.
7. Code learns nothing else about the asker by it: no name, no roles, no ID. And nobody can ask about somebody else.

### What can be asked

8. `asker.can(right, field)` answers as `can` does (RFC 71 rules 23 to 25), but for the asker. It is allowed where `can` throws.
9. `asker.canRead(collection, id, values)` gives `{ ok: true, values, restricted }`. `values` has the given fields that the asker may read, and `restricted` the names of the others, sorted with `<`.
10. A field counts as readable if the asker may read it on the record as it is now, and also on the record as it would be with these values. So a draft that moves a page to another team shows nothing to somebody who may read only one of the two.
11. If the asker may not read the record in one of these two forms, the answer is `{ ok: false, code: "data.not_found" }`, the same as for a record that is not there.
12. `asker.canSave(collection, id, values)` gives `{ ok: true }`, or `ok: false` with the `code`, and the `fields` and the `message`, that a change of the asker would get for a right (RFC 22 rule 36).
13. With `undefined` as `id`, both ask about a new record with these values.
14. **Both answer about rights alone.** They do not look at the version, at what is required or unique, at locks and at hooks. That is decided when somebody saves.
15. `values` has names of fields of the collection. An unknown name, a wrong type and `undefined` throw a `TypeError`, as in `data`.
16. In code that may write, both read the roles in its transaction, and lock the record as a change does. So nothing about it changes between the question and the saving.
17. Both take a list of 1 to 100 `{ id, values }` in place of `id` and `values`, and give a list in the same order. All of it is one question to the database for each collection.
18. `asker.rights()` gives all that the asker may do: an object with the name of each right that they have, with `when`, which is `"always"` or `"sometimes"`, and for reading and changing `fields`. A right with a condition or a restriction is `"sometimes"`. One that is absent, they do not have.
19. **A yes is no right.** `data` goes on with the rights that it has. What the code does with a no is its own matter: a plugin that forgets to ask shows more than it should.

### Data for another plugin

20. A manifest may have `takes`, an object with 1 to 10 lists, such as `panels`. Each says the form of one entry with `properties` and `required`, as settings do (RFC 10 rules 2 to 9), but without secrets.
21. A `string` there may have `is`, with `"collection"`, `"field"` or `"action"`. Then its value has to be such a name of the app. A field is named with its collection, such as `ticket.sla_due`, or without it if the entry has exactly one `string` with `is: "collection"`.
22. A manifest may have `adds`: for the key of another plugin `for`, a range of its versions by RFC 9 rule 52, and entries for its lists. `app.config.json` may have `adds` without `for`.
23. If the other plugin is not enabled, this has no effect.
24. If its version does not fit `for`, the start has the warning `plugin.addition_left_out`, and goes on without these entries.
25. If it fits, a list that it does not take, and an entry of the wrong form, give `plugin.invalid_addition`, with the plugin, the list and the place. The app does not start.
26. A plugin adds at most 200 entries to one list, and a text there has at most 1,000 characters.
27. The other plugin gets `added.panels`, a frozen list, in its code and in `describe`. Each entry has `from`, the key of the plugin or `app`. They are sorted by `from`, `app` first, and then stand as they were written.
28. A stand-in (RFC 78) may stand where a name does. The entry is there once for each name.
29. **An entry gives nobody a right and says nothing about one.** Whoever shows a field from it asks for it with the rights of the person, as always.

## Tables and types

`sys_job` gets `promised_by`, `jsonb`, in the form of the asker. For a job of the app without `runsAs` it is empty, because the asker stands there already.

```ts
export interface AskerRights {
  readonly isThere: boolean;
  can(right: RightName, field?: string): Promise<boolean>;
  canRead(collection: string, id: string | undefined, values: Values): Promise<SeenValues>;
  canRead(collection: string, list: readonly OneRecord[]): Promise<readonly SeenValues[]>;
  canSave(collection: string, id: string | undefined, values: Values): Promise<MaySave>;
  canSave(collection: string, list: readonly OneRecord[]): Promise<readonly MaySave[]>;
  rights(): Promise<Readonly<Record<string, { when: "always" | "sometimes"; fields?: readonly string[] }>>>;
}
export type SeenValues =
  | { readonly ok: true; readonly values: Values; readonly restricted: readonly string[] }
  | { readonly ok: false; readonly code: "data.not_found" };
export type MaySave =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly fields?: readonly string[]; readonly message?: string };
```

## Errors

| Code                       | When    | What to do                                                   |
| -------------------------- | ------- | ------------------------------------------------------------ |
| `plugin.invalid_addition`  | Rule 25 | Correct the entry. The text says what the other plugin takes |
| `plugin.addition_left_out` | Rule 24 | A warning. Look for a version of the plugin that fits        |

A question about rights never fails for a right. If the database cannot be asked, it fails as `data` does.

## Security and tenancy

- **What a plugin can learn:** whether this asker may read or save certain values of a record. It reads the record with its own role anyway. About other people it learns nothing.
- **A no tells the person nothing** that `data` would not tell: a hidden record and one that is not there are the same (rule 11), and the message of a restriction comes only if they may read the record (rule 12).
- **Who planned something** stands in the row of the job, as it does today for jobs that run for a person. It goes with the row.
- **Workspaces:** the asker is always one of the workspace of the request or the job.
- **Text of a stranger:** `adds` is written by the author of another plugin. Whoever shows it treats it as text. The lock file shows it to a review.

## What we did not choose, and why

| Alternative                                     | Why not                                                                                                                                   |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Asking about any member by their ID             | A plugin could find out who may do what in the whole company. For a planned change, who promised it is enough                             |
| `data` with the rights of the asker in a plugin | Then a job could act as a person who is not there, and the history would name them for it                                                 |
| A dry run of the action                         | It exists for edges and people. It runs all hooks, needs an action, and says no for many reasons that are no right                        |
| Making `can` answer for the asker everywhere    | In code with `runsAs` it would say no about what `data` gives there. Two names keep the two apart (RFC 71)                                |
| Data for another plugin through a capability    | A capability is code and has one provider. Here many plugins give something to one, and it should be readable without running any of them |

## How to test it

- **(S)** For each kind of asker, role and restriction: what `canRead` and `canSave` say is what `data` does with the rights of that asker, with random conditions, before and after.
- **(S)** Tom plans a change, and loses the right, is suspended, or his token ends: the job saves nothing.
- **(S)** A schedule and an open route: every answer is no.
- Another change of the record waits between `canSave` and the saving.
- `adds` with a plugin that is not there, in a version that does not fit, with a wrong name of a field, and with a stand-in.
