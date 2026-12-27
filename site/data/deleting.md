# Deleting and restoring

A deleted record goes into the trash for 30 days. Until then you can bring it back, with everything that went along. Afterwards it is removed for good, by itself.

```ts title="routes/remove.ts"
import { id, route } from "@unpublished/sdk";

export const removeInvoice = route("DELETE /invoices/:invoice", {
  params: { invoice: id("invoice") },
  action: "invoice.remove",
  writes: ["invoice"],
  handle: ({ params, data }) => data.invoice.delete(params.invoice),
});

export const restoreInvoice = route("POST /invoices/:invoice/bring-back", {
  action: "invoice.bringBack",
  writes: [],
  calls: ["invoice.restore"],
  async handle({ params, run }) {
    await run("invoice.restore", { id: params.invoice });
  },
});
```

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [
    allow("invoice.read"),
    allow("invoice.create"),
    allow("invoice.remove"),
    allow("invoice.bringBack"),
    allow("invoice.restore"),
  ],
});
```

**To bring it back, take the ID as a text,** as above. With `id("invoice")` in `params`, the framework looks for the invoice first, does not find it, and answers 404.

`writes` has to name the whole collection. Over REST, it is `DELETE /api/v1/invoices/<id>` with `If-Match`, and `POST /api/v1/invoices/<id>/restore`, with the rights `invoice.delete` and `invoice.restore`.

**In the trash, a record is not there:** `get` ends with 404, and no list, count or sum has it. Its [history](./history.md) can still be read. Its ID is never given to another record.

## What goes along

Every [relation](./collections.md#types) says in `onDelete` what happens to the record that points to the deleted one:

| `onDelete`                | What happens                                                      |
| ------------------------- | ----------------------------------------------------------------- |
| `"restrict"`, the default | Nothing is deleted: 409 `data.in_use`, which names the collection |
| `"cascade"`               | It is deleted too, with whatever hangs on it                      |
| `"unlink"`                | It stays, and its field is empty                                  |

- **Name what goes along in `writes` too:** `["invoice", "line"]`. Otherwise the caller needs `line.delete` as well, even if the invoice has no lines.
- **Whoever brings the invoice back needs `line.restore`,** also if it has no lines. Here, naming it in `writes` does not help.
- **500 records at most** can go in one change, with those that only lose their link.
- **A record that a [state](./states.md#lock-a-record) locks** cannot be deleted, and nothing that it hangs on by `cascade`.

## What comes back

Restoring brings back the record, what went along with it, and the links that `unlink` had emptied, if nobody has filled them since. It ends with 409 `data.conflict` if a `unique` value was given to another record meanwhile.

If your schema has changed in between, a field that is gone is left out, and a new one gets its default. A new field that is `required` and has none keeps the record in the trash.

## Two people at once

If your code has read the record and somebody else changed it since, `delete` ends with 412 `data.version_conflict`. So nobody deletes what they have not seen. `get` with `lock: true` keeps others out while you decide.

## Delete for good

There is no way to do that by hand yet. What is 30 days old goes in the night.

## Errors

| Status | `code`                  | When                                                                   |
| ------ | ----------------------- | ---------------------------------------------------------------------- |
| 404    | `data.not_found`        | There is no such record, it is hidden, or `restore` came after 30 days |
| 409    | `data.in_use`           | A record with `restrict` points to it                                  |
| 409    | `data.locked`           | A state locks it, or something that would go along                     |
| 409    | `data.conflict`         | `restore`: a value or a link is taken by now                           |
| 409    | `data.too_many_records` | Over 500 would go                                                      |
| 412    | `data.version_conflict` | Somebody changed it after your code read it                            |

## Related

- [Saving](./saving.md) · [History](./history.md)
