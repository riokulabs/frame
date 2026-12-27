# REST

Each collection has its addresses over HTTP, from the moment that its schema file is there. You write no route for them. They are for whoever calls your app from outside: a page in the browser, a script, the program of a customer.

```sh
curl "$APP/api/v1/invoices" --header "Authorization: Bearer fwt_…"
```

```json
{ "records": [{ "id": "01a2…", "version": 1, "customer": "Harbor", "status": "open" }], "more": false }
```

**Everybody gets what their [role](../core/routes.md#who-may-call-it) allows,** and nothing else. A collection that no role allows is closed, so nothing is open by accident. The plugin `@unpublished/edge-rest` in `app.config.json` answers here. Without it, there are only your own routes.

On this page: [addresses](#addresses) · [lists](#a-list) · [longer questions](#a-longer-question) · [changes](#changes) · [the same request twice](#the-same-request-twice) · [errors](#errors)

The examples use the invoices of [Getting started](../getting-started.md).

## Addresses

All of them begin with `/api/v1`. `invoices` is the `plural` in the schema file.

| Method and address            | What it does                                                                                | Right             |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ----------------- |
| `GET /invoices`               | A [list](#a-list)                                                                           | `invoice.read`    |
| `POST /invoices/.query`       | A [longer question](#a-longer-question). Also `QUERY /invoices`                             | `invoice.read`    |
| `GET /invoices/<id>`          | One record. `?select=customer,status` for a part of it                                      | `invoice.read`    |
| `GET /invoices/<id>/.history` | Its [history](../data/history.md), with `limit` and `before`                                | `invoice.read`    |
| `POST /invoices`              | A new one                                                                                   | `invoice.create`  |
| `PATCH /invoices/<id>`        | Changes the fields that you send                                                            | `invoice.update`  |
| `DELETE /invoices/<id>`       | Into the [trash](../data/deleting.md)                                                       | `invoice.delete`  |
| `POST /invoices/<id>/restore` | Back from there                                                                             | `invoice.restore` |
| `POST /offers/<id>/send`      | A step of a [state](../data/states.md), or an [action](../core/actions.md) about one record | `offer.send`      |
| `POST /customers/import`      | An action about no record that is there                                                     | `customer.import` |

A collection of a plugin has its name in front: `/csat/answers`. Members are at `/core/members`.

To change one of them, see `extend`, `replace` and `remove`, which you import from the SDK. `npx fw-dev routes` lists your own routes.

## A list

```text
GET /api/v1/invoices?filter[status]=open&filter[due][lt]=2026-03-01&sort=-due&select=due,status&limit=50
```

| Name                  | What it does                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `filter[status]=open` | Only those with this value. Ten filters at most, and all have to fit                           |
| `filter[due][lt]=…`   | A comparison: `eq`, `in`, `lt`, `lte`, `gt`, `gte`, `isEmpty`. `in` stands once for each value |
| `sort=-due,createdAt` | In this order. `-` is downwards                                                                |
| `select=due,status`   | Only these fields. `id` and `version` are always there                                         |
| `limit=50`            | 25 without it, 200 at most                                                                     |
| `after=…`             | The next page, with `next` of the last answer                                                  |
| `count=exact`         | How many there are in all. `capped` stops at 10,000                                            |
| `strong=true`         | Also what others saved in the last 5 seconds. For one record too                               |

The answer has `records`, `more`, and `next` if there are more. With `count`, it also has `"count": { "count": 2, "more": false }`. The header `Link` has the whole address of the next page.

**A field about a person cannot stand in the address.** Servers and proxies keep addresses in their logs. So `filter[customer]=Harbor` is refused if the field has `"personal": true`: ask with a document.

`curl` needs `--globoff` for the brackets.

## A longer question

With "or", a relation, or a field about a person, send the question as JSON to `.query`:

```json
{
  "where": {
    "or": [
      { "field": "customer", "op": "istartsWith", "value": "har" },
      { "field": "due", "op": "lt", "value": "2026-03-01" }
    ]
  },
  "select": ["customer", "due"],
  "sort": ["due"],
  "limit": 50
}
```

A condition is a comparison, `and`, `or`, `not`, or `relation` with `some`:

```json
{ "relation": "project", "some": { "field": "status", "op": "eq", "value": "open" } }
```

`include` brings related records along, so that one request is enough: `"include": { "project": {} }`.

**Sums and groups** are [not there yet](../not-there-yet.md#data) over REST. Write a [route](../core/routes.md#reading-data) with `data.invoice.sum`.

## Changes

```ts title="tests/rest.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("an invoice over REST", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const made = await ana.post("/api/v1/invoices", {
    body: {
      customer: "Harbor",
      email: "harbor@example.com",
      total: { amount: "120.00", currency: "EUR" },
      due: "2026-02-01",
    },
  });
  assert.equal(made.status, 201);
  assert.equal(made.headers.get("etag"), '"1"');
  const address = made.headers.get("location") as `/${string}`;

  const changed = await ana.patch(address, { headers: { "if-match": '"1"' }, body: { due: "2026-03-01" } });
  assert.equal(changed.status, 200);

  // Somebody who has still seen version 1 cannot overwrite this.
  const late = await ana.patch(address, { headers: { "if-match": '"1"' }, body: { due: "2026-04-01" } });
  assert.equal(late.status, 412);
});
```

- **`If-Match` has the version that you have seen.** Every record comes with it, as `version` and in the header `ETag`. Without it, a change that replaces something is refused with 428 `data.version_required`. See [two people at once](../data/saving.md#two-people-at-once).
- **`null` empties a field,** and what you leave out stays.
- **The answer** has `id` and the new `version`. For a new record, `Location` is its address.

From a page in the browser, the cookie of the sign-in is enough. The page has to be at the address of the app.

## The same request twice

The connection breaks off, and you do not know whether the invoice was made. Send a key of your own with each change, and the same one when you send it again:

```sh
curl "$APP/api/v1/invoices" --header "Idempotency-Key: order-4711" --json '{ … }'
```

The second request changes nothing, and gets the answer of the first one. The key counts for the one who sends it, and for 24 hours. With another body, it is 422 `request.key_reused`.

## Hidden things

| You get                                     | It means                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| 404 `data.not_found`                        | There is no such record, or you may not see it. Nobody tells you which       |
| `"restricted": ["total"]` in a record       | There is such a field, and you may not see it. `null` means that it is empty |
| `"moreHidden": ["products"]` in a record    | This field points to other records too, and you may not see them             |
| `{ "unavailable": true }` in place of an ID | The related record is there, and you may not see it                          |

## Close one

What should have no address stands in `app.config.json`, below the short name of the plugin:

```json
{
  "settings": { "rest": { "off": ["invoice.delete", "customer.read"] } }
}
```

That takes the address away, and not the right: your own routes and jobs can still do it. What somebody must not know belongs into their role.

## Errors

Every error has [one form](../core/routes.md#errors), with a `code` for your program and a `fix` for people:

| Status | `code`                      | When                                                                         |
| ------ | --------------------------- | ---------------------------------------------------------------------------- |
| 400    | `request.invalid`           | A name behind the `?` or a header that is not possible, or no JSON           |
| 403    | `access.denied`             | No role of yours allows it                                                   |
| 403    | `access.field_not_readable` | You sort or filter by a field that you may not see on every record           |
| 405    | `request.wrong_method`      | The address has other methods. `Allow` names them                            |
| 409    | `data.conflict`             | A value that may be there only once is taken                                 |
| 412    | `data.version_conflict`     | Somebody was faster. `current` has the version of now                        |
| 422    | `input.invalid`             | `faults` names each wrong field                                              |
| 422    | `data.query_too_large`      | The question would look at too many records. Add a condition that narrows it |
| 422    | `data.page_mark_invalid`    | `after` belongs to another question, or to somebody else                     |
| 428    | `data.version_required`     | `If-Match` is missing                                                        |

## Coming from NestJS

| NestJS                                                    | Here                                                     |
| --------------------------------------------------------- | -------------------------------------------------------- |
| A controller, a service, a module and DTOs for each table | Nothing                                                  |
| `@nestjs/swagger`                                         | [Not there yet](../not-there-yet.md#routes)              |
| Code for `page`, `sort` and `filter`                      | `limit` and `after`, `sort`, `filter`                    |
| `app.enableVersioning()`                                  | `/api/v1` is the version of these rules, not of your app |

## Related

- [Routes](../core/routes.md): addresses of your own · [Saving](../data/saving.md) · [Live updates](../core/routes.md#live-updates)
- Reference: [`fw-dev routes`](../reference/cli/routes.md)
