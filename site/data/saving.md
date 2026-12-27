# Saving

In a route, a job or an action that says so in `writes`, `data` can create, change and delete records. All of it is saved together, or nothing.

```ts title="routes/postpone.ts"
import { date, id, route } from "@unpublished/sdk";

export const postpone = route("POST /invoices/:invoice/postpone", {
  params: { invoice: id("invoice") },
  body: { due: date({ required: true }) },
  action: "invoice.postpone",
  writes: ["invoice.due"],
  async handle({ params, body, data }) {
    await data.invoice.update(params.invoice, { due: body.due });
  },
});
```

The examples use the invoices of [Getting started](../getting-started.md).

| Method                             | Does                                           | Gives             |
| ---------------------------------- | ---------------------------------------------- | ----------------- |
| `create({ customer, … })`          | Makes a record                                 | `{ id, version }` |
| `update(id, { due })`              | Changes the fields that you name, and no other | `{ version }`     |
| `delete(id)`                       | [Into the trash](./deleting.md)                | nothing           |
| `send(id)`, `accept(id)` and so on | A step of a [state](./states.md)               | `{ version }`     |

**`writes`** names whole collections, `"invoice"`, or single fields, `"invoice.due"`. Anything else that your code changes ends with 500 `action.undeclared`, and nothing is saved.

## Create and change

- **Every value is checked** against the schema: 422 `input.invalid` for a caller who sent it, 500 if your code made it up.
- **`null` empties a field.** A field that you leave out keeps its value, or gets its `default` in a new record.
- **`undefined` is the same as leaving the field out.** So look at a value that can be missing before you hand it on: `update(id, { customer: undefined })` changes nothing, and says nothing.
- **Nothing is written if nothing differs.** Then the version stays too.
- **An `id` of your own** is possible in `create`: `newId()` gives one. So two new records can point to each other.

Several records at once are a loop:

```ts title="routes/copy.ts"
import { id, integer, route } from "@unpublished/sdk";

export const repeat = route("POST /invoices/:invoice/repeat", {
  params: { invoice: id("invoice") },
  body: { times: integer({ required: true, min: 1, max: 12 }) },
  action: "invoice.repeat",
  writes: ["invoice"],
  async handle({ params, body, data }) {
    const { customer, email, total, due } = await data.invoice.get(params.invoice);
    const ids: string[] = [];
    for (let month = 1; month <= body.times; month += 1) {
      const next = Temporal.PlainDate.from(due).add({ months: month }).toString();
      ids.push((await data.invoice.create({ customer, email, total, due: next })).id);
    }
    return { ids };
  },
});
```

500 records at most can change at once. For more, start [jobs](../core/jobs.md), each with a part.

## Two people at once

Ana and Ben open the same invoice. Ana saves, then Ben saves, and Ana's change is gone. The framework does not let that happen without a word: **whoever replaces a value has to have seen it.**

**In your code,** the invoice that the address names is locked before `handle` begins, because its field is `id("invoice")` and `writes` has the collection. So read it, decide, and save. Nobody can come in between:

```ts title="routes/settle.ts"
import { id, refuse, route } from "@unpublished/sdk";

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  action: "invoice.settle",
  writes: ["invoice.status"],
  async handle({ params, data }) {
    const { status } = await data.invoice.get(params.invoice);
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(params.invoice, { status: "paid" });
  },
});
```

| The record comes from                                                 | Before you replace a value                                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `params`, `body` or the `input` of a job or an action, with `id("…")` | Nothing to do. It is locked                                                             |
| `find`, `each`, a relation, or anything else                          | `get(id, { lock: true })` first, or give the version: `update(id, values, { version })` |

Without one of the two, the second kind ends with 428 `data.version_required`:

```ts title="routes/settle-oldest.ts"
import { route } from "@unpublished/sdk";

export const settleOldest = route("POST /invoices/settle-oldest", {
  action: "invoice.settleOldest",
  writes: ["invoice.status"],
  async handle({ data }) {
    const { records } = await data.invoice.find({ where: { status: "open" }, sort: ["due"], limit: 1 });
    for (const { id } of records) {
      const { status } = await data.invoice.get(id, { lock: true });
      if (status === "open") {
        await data.invoice.update(id, { status: "paid" });
      }
    }
  },
});
```

Look again after the lock, as here: somebody may have been faster.

**From outside,** the caller sends the version that they have seen. Take it as a field, and hand it on. Only the name `version` is not free:

```ts title="routes/edit.ts"
import { id, integer, route, string } from "@unpublished/sdk";

export const edit = route("PUT /invoices/:invoice/customer", {
  params: { invoice: id("invoice") },
  body: { customer: string({ required: true, max: 120 }), seen: integer({ required: true }) },
  action: "invoice.edit",
  writes: ["invoice.customer"],
  handle: ({ params, body: { customer, seen }, data }) =>
    data.invoice.update(params.invoice, { customer }, { version: seen }),
});
```

If somebody was faster, the answer is 412 `data.version_conflict`, with the version of now and the names of the fields that changed. Over REST it is the same, with the header `If-Match: "3"`: every record comes with its version in `ETag`.

## Count

To add to a number, lock the record, read the number, and save the new one. The lock makes the others wait, so nothing is lost if many do it at once:

```ts
const { stock } = await data.product.get(product, { lock: true });
if (stock < 3) {
  refuse("There are not enough left.");
}
await data.product.update(product, { stock: stock - 3 });
```

The editor also offers `data.product.add`, which is to do this in one call. It is [not there yet](../not-there-yet.md#data): every call ends with 500 `action.failed`.

## A value that is there once

For a field with `"unique": true`, the database itself refuses the second one: 409 `data.conflict`, with the field in `fields`. Do not ask with `exists` first: two requests at the same moment would both hear "no".

## What a change does besides

- **It is written into the [history](./history.md),** with who did it.
- **It is an event:** `invoice.created`, `invoice.updated`. A [job](../core/jobs.md#after-an-event) can follow.
- **It can run up to three times,** if two changes meet. So call no other server in between.

## Limits

| What                        | Limit                     |
| --------------------------- | ------------------------- |
| Records in one change       | 500                       |
| Time                        | 5 seconds                 |
| Tries when two changes meet | 3, then 503 `system.busy` |

## Errors

| Status | `code`                  | When                                                                   | What to do                            |
| ------ | ----------------------- | ---------------------------------------------------------------------- | ------------------------------------- |
| 404    | `data.not_found`        | There is no such record, or the caller may not see it. Also for a link | Look at the ID and the role           |
| 409    | `data.conflict`         | A `unique` value or the ID is taken                                    | Choose another one. `fields` names it |
| 409    | `data.locked`           | The [state](./states.md#lock-a-record) locks the record                | Take the step out of it first         |
| 409    | `data.append_only`      | The collection only grows                                              | Add a new record                      |
| 409    | `data.too_many_records` | Over 500 in one change                                                 | Split it                              |
| 412    | `data.version_conflict` | Somebody else changed it first                                         | Read it again, and decide anew        |
| 422    | `input.invalid`         | A value does not fit. `faults` names each                              | Correct it                            |
| 428    | `data.version_required` | It replaces a value of a record that is not locked                     | `lock: true`, or give the version     |
| 500    | `action.undeclared`     | `writes` does not name it                                              | Add it there                          |
| 503    | `system.busy`           | Too many changed the same record                                       | Send it again                         |

## Coming from Prisma or TypeORM

| There                                      | Here                                  |
| ------------------------------------------ | ------------------------------------- |
| `$transaction(async (tx) => …)`            | Nothing. A route with `writes` is one |
| `update({ where: { id }, data })`          | `update(id, values)`                  |
| `{ increment: 1 }`                         | [Lock, read and save](#count)         |
| `upsert`                                   | `findOne`, then `create` or `update`  |
| `createMany`, `updateMany`                 | A loop                                |
| `@VersionColumn()`, optimistic locking     | Built in                              |
| `SELECT … FOR UPDATE`, `pessimistic_write` | `get(id, { lock: true })`             |

## Related

- [Deleting and restoring](./deleting.md) · [History](./history.md) · [States](./states.md)
- [Routes](../core/routes.md#changing-data): who may change what
