# Load before a route

Many routes begin with the same line: they fetch the invoice in the address. Write it once with `load`, and list it where you need it:

```ts title="routes/invoice-pages.ts"
import { id, load, refuse, route } from "@unpublished/sdk";

const invoice = load("invoice", {
  params: ["invoice"],
  get: ({ params, data }) => data.invoice.get(params.invoice),
});

export const state = route("GET /invoices/:invoice/state", {
  params: { invoice: id("invoice") },
  load: [invoice],
  handle: ({ invoice }) => ({ status: invoice.status }),
});

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  load: [invoice],
  action: "invoice.settle",
  writes: ["invoice.status"],
  async handle({ invoice, data }) {
    const { status } = await data.invoice.get(invoice.id, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(invoice.id, { status: "paid" });
  },
});
```

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.settle")],
});
```

What `get` returns stands in `handle` under the name, with its type. If it finds nothing, the answer is 404, and `handle` does not run.

A `load` needs no export. To use it in several files, keep it in one outside of the folders for code, such as `lib/loads.ts`.

## What to know

- **It has the rights of the route:** those of the caller, or of the role in `runsAs`. So one route can find a record, and another one not.
- **It only reads and locks nothing,** also in a route with `writes`. Somebody can change the record in between. So before you decide something by it, read it again with `lock: true`, as `settle` does. If you only save it, `update(invoice.id, { … }, { version: invoice.version })` is enough.
- **To go on without the record,** ask with `findOne`, which gives `undefined`.
- **A route without this part in its address does not compile:** `load` says in `params` what it needs.
- **One `load` does not see what another one gave.** If the second needs the first, make one of both.

## Which one to take

| You want                                        | Take                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| A value in `handle`                             | `load`                                                                |
| To let people in or not                         | A [role](../core/routes.md#who-may-call-it), or a [rule](./around.md) |
| Code that several routes call when they need it | A [service](../core/services.md)                                      |

## Options

`load(name, { params, get })`

| Option   | Type                          | Default | What it is                                                           |
| -------- | ----------------------------- | ------- | -------------------------------------------------------------------- |
| `get`    | function                      | needed  | Gets `params`, `data`, `can` and `use`. What it returns is the value |
| `params` | names of parts of the address | none    | What it needs of the address, as texts that the route has checked    |

The name cannot be one that `handle` has already, such as `data` or `params`.

## Coming from NestJS

A pipe that turns an ID into a record, or a decorator of your own with `createParamDecorator`. Both need the record's service from somewhere, and a condition for the user. Here `data` has that.

## Related

- [Routes](../core/routes.md) · [Saving](../data/saving.md#two-people-at-once): `lock` and `version`
