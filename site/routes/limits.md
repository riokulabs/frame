# Limits

How often somebody may call a route:

```ts title="routes/exports.ts"
import { reply, route } from "@unpublished/sdk";

export const file = route("GET /exports/customers.csv", {
  limit: "10 per hour",
  async handle({ data }) {
    const names = new Set<string>();
    for await (const { customer } of data.invoice.each({})) {
      names.add(customer);
    }
    return reply([...names].sort().join("\n"), { headers: { "content-type": "text/csv; charset=utf-8" } });
  },
});
```

The eleventh call within an hour gets 429 `limit.exceeded`, and the header `Retry-After` says when the next one can succeed.

You write a number, `per`, and `minute`, `hour` or `day`.

## Who counts

| Who calls                     | Counts                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| A member                      | By themselves, on all their devices together                                                                              |
| A token                       | By itself, and not with its member                                                                                        |
| Somebody who is not signed in | By their network address. Behind a proxy, the app has to know the [proxy](../not-there-yet.md#you-cannot-go-live-with-it) |

An open route has `"60 per minute"` if you say nothing. All others have none.

## For many routes together

A [rule](./around.md) has one count for all its routes. `by` says who shares it:

```ts title="routes/limits.ts"
import { around } from "@unpublished/sdk";

export const exports = around("/exports/*", { limit: "100 per day", by: "company" });
export const perInvoice = around("/invoices/:invoice/*", {
  limit: "30 per minute",
  by: ({ params }) => params.invoice,
});
```

- **`"company"`:** everybody in the company together.
- **A function:** all requests of the company for which it gives the same text. If it gives nothing, each caller counts by themselves. Two companies never share a count.

The route can have its own `limit` beside that. Then both hold.

## What counts

Each call counts when it arrives, also one that fails later. So 50 calls at the same moment do not all get through. Whoever may not call the route at all uses up nothing of what the company shares.

If somebody sends a change again with the same `Idempotency-Key`, they get what was saved, also over the limit.

**Each server counts for itself.** With three servers, "10 per hour" can become 30, and a restart begins anew. So a limit protects your server and a paid service. It is no way to sell "1,000 calls a month".

Wrong passwords are counted elsewhere, exactly and for all servers together.

## Errors

| Status | `code`           | When                                                          |
| ------ | ---------------- | ------------------------------------------------------------- |
| 429    | `limit.exceeded` | Too many. `Retry-After` has the seconds                       |
| 503    | `system.busy`    | Not a limit of yours: the app has more to do than it can take |

## Coming from NestJS

| NestJS                                                  | Here                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| `ThrottlerModule.forRoot([{ ttl, limit }])`             | A rule for each area, such as `around("/exports/*", { limit })` |
| `@Throttle({ default: { limit: 10, ttl: 3_600_000 } })` | `limit: "10 per hour"`                                          |
| `getTracker()`                                          | `by`                                                            |

## Related

- [Rules around routes](./around.md) · [Open and signed routes](./open-and-signed.md)
