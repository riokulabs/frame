# History

Every change of a record is written down: who, when, by which action, and each field with its old and new value. You write no code for that.

```ts title="routes/history.ts"
import { id, oneOf, route } from "@unpublished/sdk";

export const history = route("GET /invoices/:invoice/history", {
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { entries } = await data.invoice.history(params.invoice);
    const ids = entries.flatMap(({ by }) => (by && "member" in by ? [by.member] : []));
    const { records } = await data["core.member"].find({ where: { id: oneOf([...new Set(ids)]) }, limit: 100 });
    const names = new Map(records.map(({ id: member, name }) => [member, name]));
    return entries.map(({ at, action, by, fields }) => ({
      at,
      action,
      who: by && "member" in by ? (names.get(by.member) ?? null) : null,
      fields,
    }));
  },
});
```

```json
[
  {
    "at": "2026-01-05T09:00:00.000Z",
    "action": "invoice.settle",
    "who": "Ana",
    "fields": [{ "field": "status", "old": "open", "new": "paid" }]
  }
]
```

The history names a member by ID. To show the name, read the member, as above. That needs a right: `allow("core.member.read", { fields: ["name"] })`.

Over REST, it is `GET /api/v1/invoices/<id>/.history`.

## What an entry has

| Name       | What it is                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `at`       | When                                                                                                                 |
| `version`  | The version of the record afterwards                                                                                 |
| `kind`     | `create`, `update`, `delete`, `restore` or `remove`                                                                  |
| `action`   | The name of the action, such as `invoice.settle`                                                                     |
| `by`       | Who: `{ kind: "member", member }`. Other kinds are `token`, `agent`, `service` and `system`. Missing for a migration |
| `cause`    | How it came: `request`, `job`, `import`, `command`, `migration` or `sign_up`                                         |
| `causedBy` | The action that ran this one, if there is one                                                                        |
| `fields`   | Each field that changed: `field`, `old` and `new`                                                                    |
| `kept`     | `false` if values are missing, because they are too old                                                              |
| `other`    | `true` if something changed that this version of your app does not know                                              |

`by` says nothing about roles. Later versions can add more to an entry, so pass over what you do not know.

## The next page

`history(id)` gives the newest 100 entries. `more` says whether there are others, and `next` leads to them:

```ts
const first = await data.invoice.history(id, { limit: 20 });
const older = await data.invoice.history(id, { limit: 20, before: first.next });
```

| Option   | Type      | Default    | What it does                                 |
| -------- | --------- | ---------- | -------------------------------------------- |
| `limit`  | 1 to 100  | 100        | How many                                     |
| `before` | a version | the newest | Only what is older. Take `next`              |
| `strong` | `true`    | off        | Also what others saved in the last 5 seconds |

## Who may read it

- **Whoever may read all records of a collection** may read their history too.
- **Whoever may read only some,** by a role with `where`, gets 403 `access.denied`. The record as it was before may have been one that they were not to see. If that is no secret, say so in the role: `allow("invoice.read", { where: …, history: true })`.
- **A field that somebody may not read** is not in the history either, and not even its name.

## How long it is kept

| What                              | How long | The setting in `core` |
| --------------------------------- | -------- | --------------------- |
| The old and new values            | 90 days  | `keepValues`          |
| Who changed which field, and when | 400 days | `keepHistory`         |

Both take 30 to 3,650 days, such as `"keepValues": "30 days"` in `app.config.json`, and values are never kept for longer than their entry. After that time, no answer has them any more, for nobody. The one exception is the first entry of a record that never changes: its values are those of the record itself, so they are shown as long as the entry is. They leave the database by themselves, a whole month at once: **up to 31 days after nobody is shown them any more.** So promise a customer 121 days for old values, and not 90. If you make one of the two shorter, one month goes each night, and the log says which ones still wait. Backups that you made before still have them.

The ID of a deleted record is free again once nothing of its history is left.

A deleted record keeps its history. If you need something for longer, such as for the tax office, save it in a collection of your own, with `"mode": "append-only"`.

## What is not in it

- **Reading.** Nobody writes down who looked at a record.
- **A change in which nothing differs.**
- **Your reasons.** Add a field for them, such as `reason` in [States](./states.md).

## Errors

| Status | `code`           | When                                                  |
| ------ | ---------------- | ----------------------------------------------------- |
| 403    | `access.denied`  | The role opens the record only as it is now           |
| 404    | `data.not_found` | There is no such record, or the caller may not see it |

A `limit` over 100, or a `before` that is no whole number, is a fault of your code: the caller gets 500, and the log says what is wrong.

## Related

- [Saving](./saving.md) · [Deleting and restoring](./deleting.md)
- Reference: [Settings](../reference/settings.md)
