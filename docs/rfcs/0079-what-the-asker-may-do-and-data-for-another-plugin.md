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
  async handle({ params, data, asker }) {
    const { of: page, values } = await data["drafts.draft"].get(params.draft); // data.not_found, if the page is hidden from Tom (RFC 80)
    const seen = await asker.canRead(page.in, page.id, values);
    if (!seen.ok) refuse("You cannot see this draft any more.");
    return { values: seen.values, restricted: seen.restricted };
  },
});

// Tom plans it for tomorrow with later(publishPlanned, { draft }, { after: "1 day" })
export const publishPlanned = job("drafts.draft.publishPlanned", {
  input: { draft: id("drafts.draft") },
  writes: ["@pages", "drafts.draft"],
  async run({ input, data, asker }) {
    const { of: page, values, base } = await data["drafts.draft"].get(input.draft);
    const may = await asker.canSave(page.in, page.id, values);
    if (!may.ok) return; // Tom lost the right today
    await data[page.in].update(page.id, values, { version: base });
  },
});
```

Tom may read pages, but not their price. He gets `{ "values": { "title": "Winter sale" }, "restricted": ["price"] }`.

`@pages` stands for the collections that the app names (RFC 78), and `of` for the page to which the draft belongs (RFC 80).

In NestJS, a guard decides before the handler and knows no fields. A library such as CASL can answer such questions, for rules that the app writes a second time for it.

And in the manifest of a plugin for deadlines, for an admin with the key `admin`:

```json
"adds": { "admin": { "for": "^1.0", "panels": [{ "title": "Deadline", "collection": "ticket", "fields": ["sla_due"] }] } }
```

## Rules

### Who the asker is

1. `asker` stands in the object that a route, an action, a hook, a job, a service and an edge get, in the app and in a plugin.
2. It is whoever began the request, also in code with `runsAs` and in code of a plugin, where `data` has the rights of a role.
3. In a job, it is whoever began the request that promised it. The row of each job keeps that, also of one that runs with a role, in the form of RFC 43 rule 13. A job that a job promises has the same one. If the row of a job with a role does not have it, because an older release wrote it, nobody is the asker, and never the role.
4. In a schedule, on an open route and on a signed one there is nobody. Then `asker.isThere` is `false`. `can` gives `false`, `canRead` the answer of rule 13, `canSave` `ok: false` with `auth.required`, and `rights` an empty object.
5. **The rights of now count,** also in a job that was promised a month ago. A member who is not active any more, a token that has ended, and a secret of it that no longer counts are nobody.
6. For an agent, both sides count, as everywhere (RFC 22 rule 31). For a token, its scope counts too.
7. Code learns nothing else about the asker by it: no name, no roles, no ID. Only rule 21 says more, and needs a yes of the app. Nobody can ask about somebody else.
8. The history says of a change in a job with a role who promised it, as `promisedBy` beside `by`. It has the same form, and is shown and hidden by the same rules as `by`. It stands in the commit record, so it is there also after the job is gone. The role did it, and not the person.

### What can be asked

9. **A question about rights is a question about the data:** a right to salaries below 5,000 tells what stands there. So where `data` has the rights of a role, this role needs a grant to read the collection, without `fields`, for each question about it. Otherwise the question throws `access.denied`. If the role may not read the record itself, the answer is `data.not_found`.
10. `asker.can(right, field)` answers as `can` does (RFC 71 rules 23 to 25), but for the asker. It is allowed where `can` throws.
11. `asker.canRead(collection, id, values)` gives `{ ok: true, values, restricted }`. `values` has the given fields that the asker may read, and `restricted` the names of the others, sorted with `<`. A link to a record that the asker may not read is `{ "unavailable": true }` there, as in every answer (RFC 27 rule 15).
12. A field counts as readable if the asker may read it on the record as it is now, and also on the record as it would be with these values. So a draft that moves a page to another team shows nothing to somebody who may read only one of the two.
13. If the asker may not read the record in one of these two forms, the answer is `{ ok: false, code: "data.not_found" }`, the same as for a record that is not there.
14. `asker.canSave(collection, id, values)` gives `{ ok: true }`, or `ok: false` with the `code`, and the `fields` and the `message`, that a change of the asker would get for a right (RFC 22 rule 36).
15. A new link to a record that the asker may not read is a no as well: `data.not_found`, with the name of the field. So is a field that no such change can set, such as a state: `access.field_denied`.
16. With `undefined` as `id`, both ask about a new record with these values.
17. **Both answer about rights alone.** They do not look at the version, at what is required or unique, at locks and at hooks. That is decided when somebody saves.
18. `values` has names of fields of the collection. An unknown name, a wrong type and `undefined` throw a `TypeError`, as in `data`.
19. In code that may write, both read the roles in its transaction, and lock the record as a change does, several in the order of their IDs. So nothing about it changes between the question and the saving.
20. Both take a list of 1 to 100 `{ id, values }` in place of `id` and `values`, and give a list in the same order. All of it is one question to the database for each collection.
21. `asker.rights()` is for a plugin such as an admin. Its role needs the right `core.asker.rights`, with the yes of the app in `mayUse`. Otherwise it throws `access.denied`. It gives all that the asker may do: an object with the name of each right that they have, with `when`, which is `"always"` or `"sometimes"`, and for reading and changing `fields`. A right with a condition or a restriction is `"sometimes"`. One that is absent, they do not have.
22. **A yes is no right.** `data` goes on with the rights that it has. What the code does with a no is its own matter: a plugin that forgets to ask shows more than it should.

### Data for another plugin

23. A manifest may have `takes`, an object with 1 to 10 lists, such as `panels`. Each says the form of one entry with `properties` and `required`, as settings do (RFC 10 rules 2 to 9), but without secrets.
24. A `string` there may have `is`, with `"collection"`, `"field"` or `"action"`. Then its value has to be such a name of the app. A field is named with its collection, such as `ticket.sla_due`, or without it if the entry has exactly one `string` with `is: "collection"`.
25. A manifest may have `adds`: for the key of another plugin `for`, a range of its versions by RFC 9 rule 52, and entries for its lists. `app.config.json` may have `adds` without `for`.
26. If the other plugin is not enabled, this has no effect.
27. If its version does not fit `for`, the start has the warning `plugin.addition_left_out`, and goes on without these entries.
28. If it fits, a list that it does not take, and an entry of the wrong form, give `plugin.invalid_addition`, with the plugin, the list and the place. The app does not start.
29. A plugin adds at most 200 entries to one list, as it wrote them, and a text there has at most 1,000 characters.
30. The other plugin gets `added.panels`, a frozen list, in its code and in `describe`. Each entry has `from`, the key of the plugin or `app`. They are sorted by `from`, `app` first, and then stand as they were written.
31. A stand-in (RFC 78) may stand where a name does. The entry is there once for each name.
32. **An entry gives nobody a right and says nothing about one.** Whoever shows a field from it asks for it with the rights of the person, as always.

## Tables and types

`sys_job` gets `promised_by`, `jsonb`, in the form of the asker. For a job of the app without `runsAs` it is empty, because the asker stands there already. `sys_commit` gets it too, for changes in a job with a role.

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
| `plugin.invalid_addition`  | Rule 28 | Correct the entry. The text says what the other plugin takes |
| `plugin.addition_left_out` | Rule 27 | A warning. Look for a version of the plugin that fits        |

A question about rights never fails for a right. If the database cannot be asked, it fails as `data` does.

## Security and tenancy

- **What a plugin can learn:** whether this asker may read or save certain values of a record that it may read itself (rule 9). About other people it learns nothing.
- **A no tells the person nothing** that `data` would not tell: a hidden record and one that is not there are the same (rule 13), and the message of a restriction comes only if they may read the record (rule 14).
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
- **(S)** A schedule, an open route, and a job from a release that did not write `promised_by`: every answer is no.
- **(S)** A plugin that was given `page` asks about `salary`: refused, for each question.
- Another change of the record waits between `canSave` and the saving.
- `adds` with a plugin that is not there, in a version that does not fit, with a wrong name of a field, and with a stand-in.
