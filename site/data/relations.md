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

Nothing is written on the side of the invoice. The other direction is there by itself, and is called `lines`: the `plural` of the collection that points here. For another name, write `inverse` beside `target`, such as `"inverse": "positions"`. If two relations of one collection lead to the same place, one of them needs it. The invoices are those of [Getting started](../getting-started.md). After a change in `schema/`, [plan a migration](../getting-started.md#add-your-data).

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

Without `include`, you get the ID, or `{ unavailable: true }` if the caller may not see that record. With it, the record stands in its place:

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
      include: { lines: { select: ["pieces", "price"], include: { product: { select: ["name"] } } } },
    });
    return invoice.lines;
  },
});
```

`get`, `findOne`, `find`, `page` and `each` all take `include`. Each relation is one more question to the database, however many records there are, so there is nothing to optimize for a list.

| In `include`, a relation takes | To one record | To many: `lines` | What it does                                        |
| ------------------------------ | ------------- | ---------------- | --------------------------------------------------- |
| `true`                         | yes           | yes              | All fields that are allowed                         |
| `select`                       | yes           | yes              | Only these fields                                   |
| `include`                      | yes           | yes              | Relations of that record, 3 levels deep             |
| `where`, `sort`, `limit`       | no            | yes              | Which of them, as in [`find`](./reading.md#options) |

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

In a list from the other side, hidden records are left out, and all the others are there. With a `limit`, it is `{ records, more }` in place of the list, and `more` says whether there are others.

### Never add up an included list

```ts
await data.line.sum("pieces", { invoice }); // Right, however many lines there are.
```

`sum` and `count` take a relation in their condition like any other field. A list can have a `limit`, be too long for one answer, or miss what is hidden.

## Find by a related record

By its ID, a relation is a field like any other:

```ts
data.line.find({ where: { invoice } });
```

By what stands **in** the other record, write a path with a dot, or `some` and `none` for the other direction:

```ts title="routes/with-product.ts"
import { gte, none, route, some } from "@unpublished/sdk";

export const withProduct = route("GET /products/:name/invoices", {
  async handle({ params, data }) {
    const invoices = await data.invoice.find({
      where: { lines: some({ "product.name": params.name, pieces: gte(2) }) },
      select: ["customer"],
    });
    return invoices;
  },
});

export const withoutLines = route("GET /invoices/without-lines", {
  handle: ({ data }) => data.invoice.count({ lines: none() }),
});
```

| Condition                      | Fits if                                                                     |
| ------------------------------ | --------------------------------------------------------------------------- |
| `"product.name": "Chair"`      | The related record has this value. With any function, such as `lt` or `not` |
| `"product.madeBy.name": "Ana"` | The same over two relations, which is the most                              |
| `lines: some({ … })`           | One of the related records has **all** of these values                      |
| `lines: none({ … })`           | None of them has                                                            |
| `lines: some()`, `none()`      | There is one, or there is none                                              |

- **`empty()` and `not` also fit if there is no related record:** a line without a product has no `"product.name"` either.
- **It works everywhere:** in `find`, `each`, `findOne`, `exists`, `count` and `sum`.
- **`every`** is there only in the long form of a [condition](./reading.md#or): `{ relation: "lines", every: { … } }`. It also finds an invoice without any line. There, `some` and `none` are written in the same way.

**What the caller may not see does not count.** An invoice is not found by a line that is hidden from them, and `none()` can be true although there is one. Behind a hidden product, nothing fits, not even `not`. Whoever may read no line at all gets 403 `access.field_not_readable`, for `some` and `none` as for `include`.

## Point to several records

With `"many": true`, one field points to any number of records. A bundle has several products, and a product stands in several bundles:

```json title="schema/bundle.json"
{
  "format": 1,
  "id": "col_bundle",
  "name": "bundle",
  "plural": "bundles",
  "scope": "workspace",
  "fields": [
    { "id": "fld_bundle_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": false },
    {
      "id": "fld_bundle_products",
      "name": "products",
      "type": "relation",
      "target": "product",
      "many": true,
      "onDelete": "unlink",
      "personal": false
    }
  ]
}
```

A new bundle takes a list of IDs: `data.bundle.create({ name: "Garden", products: [chair, table] })`. Later, add or remove single ones:

```ts title="routes/bundles.ts"
import { id, includes, route } from "@unpublished/sdk";

const params = { bundle: id("bundle") };
const body = { product: id("product", { required: true }) };

export const addProduct = route("POST /bundles/:bundle/products", {
  params,
  body,
  action: "bundle.addProduct",
  writes: ["bundle"],
  handle: ({ params, body, data }) => data.bundle.update(params.bundle, { products: { add: [body.product] } }),
});

export const removeProduct = route("DELETE /bundles/:bundle/products/:product", {
  params: { ...params, product: id("product") },
  action: "bundle.removeProduct",
  writes: ["bundle"],
  handle: ({ params, data }) => data.bundle.update(params.bundle, { products: { remove: [params.product] } }),
});

export const bundle = route("GET /bundles/:bundle", {
  params,
  handle: ({ params, data }) => data.bundle.get(params.bundle),
});

export const bundlesWithProducts = route("GET /bundles", {
  async handle({ data }) {
    const bundles = await data.bundle.find({ include: { products: { select: ["name"] } } });
    return bundles.map(({ name, products }) => ({ name, products: products.map((one) => one.name) }));
  },
});

export const bundlesOfProduct = route("GET /products/:product/bundles", {
  params: { product: id("product") },
  async handle({ params, data }) {
    const bundles = await data.bundle.find({ where: { products: includes(params.product) }, select: ["name"] });
    return bundles.map(({ name }) => name);
  },
});
```

| You write                                             | What it does                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `update(id, { products: { add: [a], remove: [b] } })` | Changes only these. Two people can do it at the same time, and both links are there after |
| `update(id, { products: [a, b] }, { version })`       | Replaces the whole list, so it needs the `version` that you read                          |
| `get(id)`, `findOne(…)`                               | `products` is a list of IDs                                                               |
| `find`, `page`, `each`                                | `products` is a list of records, and there only if `include` names it                     |

- **What the caller may not see is left out.** Then the record has `moreHidden: ["products"]`, which never says how many there are. A whole list keeps these links.
- **1,000 links at most for one record.** One more gives 409 `data.too_many_links`.
- **`required`, `unique` and `"cascade"` cannot stand there,** and the links have no order of their own.
- **A relation that is there cannot become one with `many`,** nor the other way round. Add a second field. A plugin cannot have such a field yet.

### Find by one of them

| Condition                                          | Fits if                                              |
| -------------------------------------------------- | ---------------------------------------------------- |
| `products: includes(id)`, `not(includes(id))`      | This product is among them, or is not                |
| `products: some({ name: "Chair" })`, `none({ … })` | One of them has all of these values, or none has     |
| `products: empty()`, `notEmpty()`                  | There is none, or there is one                       |
| `bundles: some({ … })`                             | The same from a product: one of its bundles has them |

What the caller may not see does not count, as [above](#find-by-a-related-record). The long form also has `every`. `exists` takes only `empty()` of them, so ask with `count` or `findOne`.

In a role, `related` asks about each of them. Whoever has this role changes a bundle only while the company makes all of its products itself:

```ts title="access/own-bundles.ts"
import { allow, defineRole, related } from "@unpublished/sdk";

export const ownBundles = defineRole("own-bundles", {
  grants: [
    allow(["bundle.read", "product.read"]),
    allow("bundle.update", {
      where: ({ record }) => related(record, "products").every((product) => product.madeBy.isSet()),
    }),
  ],
});
```

- **A role counts every link,** also one that the person cannot see. Otherwise somebody could change a bundle with a product that they know nothing about.
- **Without any link, `some`, `every` and `none` never fit in a role.** So nobody with this role changes an empty bundle, or takes the last product out. If they may, add `.or(record.products.isEmpty())`.
- **The rule holds before and after a change.** Who adds a product that does not fit gets 403 `access.denied`.

Over [REST](../programs/rest.md), it is the same: `PATCH /api/v1/bundles/<ID>` with `{ "products": { "add": ["<ID>"] } }`.

**Does the link itself need a value,** such as how many chairs? Then make a collection between the two, as `line` above.

## What a deletion does

`onDelete` says what happens to the line when somebody deletes the invoice:

| `onDelete`                | What happens                                                               |
| ------------------------- | -------------------------------------------------------------------------- |
| `"restrict"`, the default | The invoice stays: 409 `data.in_use`, as long as a line points to it       |
| `"cascade"`               | The line goes into the trash too, and comes back with the invoice          |
| `"unlink"`                | The line stays, and its field is empty. Not for a field that is `required` |

**A deletion that can take lines along needs the right for them,** even if the invoice has none. Name them in the route: `writes: ["invoice", "line"]`. Otherwise the caller needs `line.delete`, or gets 403 `access.denied`. To bring the invoice back, they need `line.restore`. 500 records at most can go in one change. See [Deleting](./deleting.md#what-goes-along).

## Link to a person

A member of the company is a record of the collection `core.member`, as `madeBy` above has it. A role has to be allowed to see members, or nobody can save the link or read the name:

```ts title="access/stock.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const stock = defineRole("stock", {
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

Without the last line, saving the link is 404 `data.not_found`, although the member exists. `npx fw-dev check` warns you with `access.cannot_link` if a role may fill in a relation and read nothing behind it.

## Options of the field

| Option     | Type                                    | Default                         | What it does                                              |
| ---------- | --------------------------------------- | ------------------------------- | --------------------------------------------------------- |
| `target`   | name of a collection                    | needed                          | Where it points                                           |
| `onDelete` | `"restrict"`, `"cascade"` or `"unlink"` | `"restrict"`                    | See [above](#what-a-deletion-does)                        |
| `required` | `true`                                  | `false`                         | It cannot be empty                                        |
| `inverse`  | a name                                  | the `plural` of this collection | What the target calls the records that point to it        |
| `unique`   | `true`                                  | `false`                         | Only one record can point there: one to one               |
| `many`     | `true`                                  | `false`                         | It points to [several records](#point-to-several-records) |
| `personal` | `true` or `false`                       | needed                          | Whether the link itself says something about a person     |

Every relation has an index by itself.

## Errors

The two with 500 are mistakes in your code, so the caller gets `system.unexpected`, and the log has the line in your code.

| Status | `code`                 | When                                                                     | What to do                                           |
| ------ | ---------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------- |
| 404    | `data.not_found`       | The record that a link should point to is hidden or gone                 | See that the role may read that collection           |
| 409    | `data.in_use`          | Something with `restrict` points to what you delete                      | Delete that first, or choose another `onDelete`      |
| 500    | `input.invalid`        | A relation or a field that is not there                                  | The message lists those there are                    |
| 500    | `data.query_too_large` | More than 10,000 records with all that come along, or more than 3 levels | Give the list a `limit`, or ask with `each` or `sum` |

## Coming from Prisma or TypeORM

| There                                                | Here                                                 |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `lines Line[]`, `@OneToMany()`                       | Nothing. `lines` is there by itself                  |
| `@relation(fields: [invoiceId], references: [id])`   | `"type": "relation", "target": "invoice"`            |
| `invoiceId` beside `invoice`                         | One field, `invoice`                                 |
| `include: { lines: { include: { product: true } } }` | `include: { lines: { include: { product: true } } }` |
| `where: { product: { name: "Chair" } }`              | `where: { "product.name": "Chair" }`                 |
| `where: { lines: { some: { … } } }`                  | `where: { lines: some({ … }) }`                      |
| `onDelete: Cascade`, `SetNull`, `Restrict`           | `"cascade"`, `"unlink"`, `"restrict"`                |
| `tags Tag[]` on both sides, `@ManyToMany()`          | `"many": true` on one side                           |

## Related

- [Reading](./reading.md)
- [Jobs](../core/jobs.md): work through a long list
- Reference: [Types of fields](../reference/field-types.md)
