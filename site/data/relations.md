# Relations

A relation is a field that points to another record. It stands on the side that has one: an invoice has many lines, so each line points to its invoice.

```json title="schema/line.json"
{
  "format": 1,
  "id": "col_line",
  "name": "line",
  "plural": "lines",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_line_invoice",
      "name": "invoice",
      "type": "relation",
      "target": "invoice",
      "required": true,
      "onDelete": "cascade",
      "personal": false
    },
    { "id": "fld_line_product", "name": "product", "type": "relation", "target": "product", "personal": false },
    { "id": "fld_line_pieces", "name": "pieces", "type": "integer", "min": 1, "required": true, "personal": false },
    { "id": "fld_line_price", "name": "price", "type": "money", "required": true, "personal": false }
  ]
}
```

```json title="schema/product.json"
{
  "format": 1,
  "id": "col_product",
  "name": "product",
  "plural": "products",
  "scope": "workspace",
  "fields": [
    { "id": "fld_product_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": false },
    { "id": "fld_product_made_by", "name": "madeBy", "type": "relation", "target": "core.member", "personal": true }
  ]
}
```

Nothing is written on the side of the invoice. The other direction is there by itself, and is called `"line.invoice"`: the collection, a dot and the field. The invoices are those of [Getting started](../getting-started.md). After a change in `schema/`, [plan a migration](../getting-started.md#add-your-data).

## Save a link

A relation holds the ID of the other record:

```ts title="routes/add-line.ts"
import { id, integer, money, route } from "@unpublished/sdk";

export const addLine = route("POST /invoices/:invoice/lines", {
  params: { invoice: id("invoice") },
  body: {
    product: id("product", { required: true }),
    pieces: integer({ required: true, min: 1 }),
    price: money({ required: true }),
  },
  action: "invoice.addLine",
  writes: ["line"],
  handle: ({ params, body, data }) => data.line.create({ invoice: params.invoice, ...body }),
});
```

Whoever saves it has to be allowed to see both records. Otherwise the answer is 404 `data.not_found`, as for an ID that does not exist. To take a link out, save `null`.

## Bring related records along

Without `include`, you get the ID. With it, the record stands in its place:

```ts title="routes/line.ts"
import { id, route } from "@unpublished/sdk";

export const line = route("GET /lines/:line", {
  params: { line: id("line") },
  handle: ({ params, data }) =>
    data.line.get(params.line, { include: { invoice: { select: ["customer"] }, product: true } }),
});
```

```json
{
  "pieces": 2,
  "price": { "amount": "40.0000", "currency": "EUR" },
  "invoice": { "customer": "Harbor" },
  "product": { "name": "Chair", "madeBy": null }
}
```

Every record also has its `id` and `version`, which are left out here. `true` brings all fields, and `select` only some.

From the other side, it is a list with `records` and `more`:

```ts title="routes/with-lines.ts"
import { id, route } from "@unpublished/sdk";

export const withLines = route("GET /invoices/:invoice/lines", {
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const invoice = await data.invoice.get(params.invoice, {
      include: { "line.invoice": { select: ["pieces", "price"], include: { product: { select: ["name"] } } } },
    });
    return invoice["line.invoice"].records;
  },
});
```

`get`, `findOne`, `find` and `each` all take `include`. Each relation is one more question to the database, however many records there are, so there is nothing to optimize for a list.

| In `include`, a relation takes | To one record | To many: `"line.invoice"` | What it does                                        |
| ------------------------------ | ------------- | ------------------------- | --------------------------------------------------- |
| `true`                         | yes           | yes                       | All fields that are allowed                         |
| `select`                       | yes           | yes                       | Only these fields                                   |
| `include`                      | yes           | yes                       | Relations of that record, 3 levels deep             |
| `where`, `sort`, `limit`       | no            | yes                       | Which of them, as in [`find`](./reading.md#options) |

### When it is hidden, gone or empty

| The field of a relation to one record | Means                                            |
| ------------------------------------- | ------------------------------------------------ |
| The record                            | It is there                                      |
| `null`                                | The field is empty                               |
| `{ unavailable: true }`               | The caller may not see it, or it is in the trash |

Your editor makes you ask before you use it:

```ts
const { product } = await data.line.get(id, { include: { product: true } });
const name = product === null || "unavailable" in product ? "?" : product.name;
```

In a list from the other side, hidden records are left out.

### Never add up an included list

```ts
await data.line.sum("pieces", { invoice }); // Right, however many lines there are.
```

`sum` and `count` take a relation in their condition like any other field. A list can have a `limit`, or be too long for one answer.

## Find by a related record

By its ID, a relation is a field like any other:

```ts
data.line.find({ where: { invoice } });
```

By what stands **in** the other record, name the relation in the long form of a [condition](./reading.md#not-and-or):

```ts title="routes/with-product.ts"
import { route } from "@unpublished/sdk";

export const withProduct = route("GET /products/:name/invoices", {
  async handle({ params, data }) {
    const { records } = await data.invoice.find({
      where: {
        relation: "line.invoice",
        some: { relation: "product", some: { field: "name", op: "eq", value: params.name } },
      },
      select: ["customer"],
    });
    return records;
  },
});
```

| Word    | Fits if                                                                          |
| ------- | -------------------------------------------------------------------------------- |
| `some`  | At least one related record fits. Also the word for a relation to **one** record |
| `every` | All of them fit, also if there is none                                           |
| `none`  | None of them fits, also if there is none                                         |

**`"product.name"` in a condition is not possible,** neither in the short form nor as a `field`. Your editor accepts it in the long form, and then the question ends with 422 `input.invalid`. In `sort`, `"product.name"` works.

What the caller may not see does not count: an invoice with a line that is hidden from them is not found by it.

## What a deletion does

`onDelete` says what happens to the line when somebody deletes the invoice:

| `onDelete`                | What happens                                                               |
| ------------------------- | -------------------------------------------------------------------------- |
| `"restrict"`, the default | The invoice stays: 409 `data.in_use`, as long as a line points to it       |
| `"cascade"`               | The line goes into the trash too, and comes back with the invoice          |
| `"unlink"`                | The line stays, and its field is empty. Not for a field that is `required` |

500 records at most can go in one change.

## Link to a person

A member of the company is a record of the collection `core.member`, as `madeBy` above has it. A role has to be allowed to see members, or nobody can save the link or read the name:

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [
    allow("invoice.read"),
    allow("invoice.create"),
    allow("invoice.addLine"),
    allow("line.read"),
    allow("product.read"),
    allow("product.create"),
    allow("core.member.read", { fields: ["name"] }),
  ],
});
```

Without the last line, saving the link is 404 `data.not_found`, although the member exists.

## Options of the field

| Option     | Type                                    | Default      | What it does                                          |
| ---------- | --------------------------------------- | ------------ | ----------------------------------------------------- |
| `target`   | name of a collection                    | needed       | Where it points                                       |
| `onDelete` | `"restrict"`, `"cascade"` or `"unlink"` | `"restrict"` | See [above](#what-a-deletion-does)                    |
| `required` | `true`                                  | `false`      | It cannot be empty                                    |
| `unique`   | `true`                                  | `false`      | Only one record can point there: one to one           |
| `personal` | `true` or `false`                       | needed       | Whether the link itself says something about a person |

Every relation has an index by itself.

**Many to many,** such as invoices and tags, needs a collection between the two, with one relation to each. A field with several links is [not there yet](../not-there-yet.md#data).

## Errors

| Status | `code`                 | When                                                     | What to do                                           |
| ------ | ---------------------- | -------------------------------------------------------- | ---------------------------------------------------- |
| 404    | `data.not_found`       | The record that a link should point to is hidden or gone | See that the role may read that collection           |
| 409    | `data.in_use`          | Something with `restrict` points to what you delete      | Delete that first, or choose another `onDelete`      |
| 422    | `input.invalid`        | A relation or a field that is not there                  | The message lists those there are                    |
| 422    | `data.query_too_large` | Too many records come along, or more than 3 levels       | Give the list a `limit`, or ask with `each` or `sum` |

## Coming from Prisma or TypeORM

| There                                                | Here                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `lines Line[]`, `@OneToMany()`                       | Nothing. `"line.invoice"` is there by itself                  |
| `@relation(fields: [invoiceId], references: [id])`   | `"type": "relation", "target": "invoice"`                     |
| `invoiceId` beside `invoice`                         | One field, `invoice`                                          |
| `include: { lines: { include: { product: true } } }` | `include: { "line.invoice": { include: { product: true } } }` |
| `where: { product: { name: "Chair" } }`              | `{ relation: "product", some: { field: "name", … } }`         |
| `where: { lines: { some: … } }`                      | `{ relation: "line.invoice", some: … }`                       |
| `onDelete: Cascade`, `SetNull`, `Restrict`           | `"cascade"`, `"unlink"`, `"restrict"`                         |
| `@ManyToMany()`                                      | A collection between the two                                  |

## Related

- [Reading](./reading.md)
- [Jobs](../core/jobs.md): work through a long list
