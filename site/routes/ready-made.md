# Change a ready-made address

Each collection has its addresses already, such as `GET /api/v1/invoices/:id`. The plugin `@unpublished/edge-rest` brings them. If one does not fit, change that one alone:

```ts title="routes/changes.ts"
import { extend, remove, replace } from "@unpublished/sdk";

export const withPage = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer }) => ({ ...answer, page: `/invoices/${params.id}/page` }),
});

export const newest = replace("GET /api/v1/invoices", {
  async handle({ data }) {
    const { records } = await data.invoice.page({ sort: ["-createdAt"], limit: 10 });
    return records;
  },
});

export const noDelete = remove("DELETE /api/v1/invoices/:id");
```

Export them from a file in `routes/`. `npx fw-dev routes` shows what is there now.

## Add to an answer

`extend` runs after the address has answered with yes. What `after` returns is sent in its place, with the same status and headers. If it returns nothing, the answer stays.

| `after` gets      | What it is                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `answer`          | What this caller would have got. Nothing that they may not read is in it                                   |
| `params`, `query` | What was sent, as texts                                                                                    |
| `data`, `use`     | The records that they may see, and your [services](../core/services.md)                                    |
| `can`             | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do) |

It works for addresses that read. For one that changes something, take `replace`, or a [hook](../core/hooks.md).

**It is no way to hide a field.** What `after` takes out still stands in the list and in every other answer. Take the right to the field out of the [role](../core/routes.md#who-may-call-it).

## Put your own there

`replace` takes what [`route`](../core/routes.md#options) takes. Nothing of the old address counts any more: who may call it, what comes in and what goes out is what you write. [Rules](./around.md) hold for it, as for each route of yours.

Several can `extend` one address, in the order of their files. `replace` and `remove` stand alone.

## Close it

After `remove`, the address answers 405, or 404 if it has no other method left.

**The change behind it is still possible.** `data.invoice.delete` works in your code, and so does the action in a job. `check` names these other ways. If nobody should do it at all, take the right out of the roles, or write a hook that refuses.

## An address of your own beside them

Everything below `/api/v1` belongs to the plugin. A plain `route("GET /api/v1/invoices/unpaid", …)` stops the start with `route.taken`, because nobody would reach it. Take an address outside, such as `/invoices/unpaid`.

## Errors

At the start:

| `code`             | When                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `route.unknown`    | There is no such address. It names the closest                                                               |
| `route.taken`      | Two files `replace` or `remove` the same address, or a plain `route` stands below `/api/v1`                  |
| `route.invalid`    | `extend` at an address that changes something, or one of the three at a route of your own: change that route |
| `route.other_ways` | A warning: the address is closed, and the action can still run in the ways that it names                     |

## Related

- [Routes](../core/routes.md) · [Hooks](../core/hooks.md) · [Rules around routes](./around.md)
- Reference: [`fw-dev routes`](../reference/cli/routes.md)
