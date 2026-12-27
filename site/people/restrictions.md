# Restrictions

A role allows. A restriction refuses, for everybody and whatever their roles say:

```ts title="access/limits.ts"
import { defineRestriction } from "@unpublished/sdk";

export const keepPaid = defineRestriction("invoice.delete", {
  must: ({ record }) => record.status.ne("paid"),
  message: "A paid invoice cannot be deleted.",
});
```

```json
{ "title": "A paid invoice cannot be deleted.", "status": 403, "code": "access.restricted" }
```

It holds for REST, for your code, for a job, for `runsAs` and for a plugin. So it is the place for a rule that nobody should be able to forget. Export it from a file in `access/`.

## What it can say

`defineRestriction(right, { must, message })`. The first value is one right, such as `invoice.update`: see [which rights there are](./roles.md#which-rights-there-are).

| Option    | Type                            | Default | What it does                                                                        |
| --------- | ------------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `must`    | function that gives a condition | needed  | What has to be true. The words are those of [`where`](./roles.md#only-some-records) |
| `message` | text                            | needed  | What the caller hears                                                               |
| `history` | `true`                          | `false` | Only for reading: the [history](../data/history.md) stays open                      |

**An empty field fits no `ne`.** An invoice without a status could not be deleted with the rule above, which is the safe side.

**For a change,** it has to be true before and afterwards. So with `must: record.status.ne("paid")` for `invoice.update`, nobody can change a paid invoice, and nobody can set one to paid with an ordinary update.

**For reading,** a record that does not fit is not there: it is in no list and no sum, and asking for it is 404.

```ts title="access/confidential.ts"
import { defineRestriction } from "@unpublished/sdk";

export const ownCustomer = defineRestriction("invoice.read", {
  must: ({ record, principal }) => record.customer.ne("Our own company").or(record.createdBy.eq(principal.member)),
  message: "Only whoever wrote it may see an invoice to our own company.",
});
```

## Which one to take

| You want                                             | Take                                                       |
| ---------------------------------------------------- | ---------------------------------------------------------- |
| Some people may do something                         | A [role](./roles.md)                                       |
| Nobody may, whoever they are                         | A restriction                                              |
| A status that goes only one way, or locks the record | A [state](../data/states.md)                               |
| It depends on more than the record, such as a count  | A [hook](../core/hooks.md), or `refuse` in your own action |

## Try it

After you have written one, ask for something that it has to refuse. A file in the wrong place refuses nothing, and nobody tells you:

```ts title="tests/restrictions.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("a paid invoice stays, whoever asks", async () => {
  const { system } = await app.workspace();
  const { id } = await system.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
    status: "paid",
  });
  const answer = await system.tryRun("invoice.delete", { id, version: 1 });
  assert.partialDeepStrictEqual(answer, { ok: false, code: "access.restricted" });
});
```

`system` may do everything that a role can allow, and still not this.

## Related

- [Roles and grants](./roles.md) · [States](../data/states.md#lock-a-record) · [Hooks](../core/hooks.md)
