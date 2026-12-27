# How a request runs

What happens between the address that somebody calls and the answer that they get, step by step. You need this page when something is refused and you want to know where, or when you write a [rule around routes](./around.md).

| Step                                                                                                       | If it fails                                                      |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1. **Find the route.** A fixed word wins over a part with a colon: `/invoices/unpaid` over `/invoices/:id` | 404 `request.unknown_address`, 405 `request.wrong_method`        |
| 2. **Who is it?** The cookie of a sign-in, a token, or a signature                                         | 401 `auth.required`                                              |
| 3. **Which company,** and are they a member of it?                                                         | 404 `workspace.not_found`                                        |
| 4. **The rules around the route,** from the outside in: roles, limit, your code                            | 403 `access.denied`, 429 `limit.exceeded`, or what the rule says |
| 5. **May they call it?** `roles` of the route, or the right to its `action`                                | 403 `access.denied`                                              |
| 6. **Is what they sent right?** `params`, `query` and `body`                                               | 422 `input.invalid`                                              |
| 7. **With `writes`:** the transaction begins. A record that an `id("…")` names is locked                   | 404 `data.not_found`, 412 `data.version_conflict`                |
| 8. **`load`,** in the order of the list, and then **`handle`**                                             | What they refuse or throw                                        |
| 9. **With `writes`:** all is saved, with the history and the jobs                                          | 503 `system.busy`, after three tries                             |
| 10. **Back through the rules,** from the inside out, and the answer is sent                                |                                                                  |

Three things follow from this order:

- **Nobody learns from an error what they may not know.** Somebody without the right hears 403 before their input is looked at.
- **Your code gets only what is right.** In `handle`, nothing has to be checked again.
- **Rules run once, and `handle` perhaps three times.** Two changes that meet are tried again from step 7 on. So call no other server in a route with `writes`: start a [job](../core/jobs.md).

An open route has its own limit before all this, 60 calls a minute for each sender. A signed message has an order of its own: see [open and signed routes](./open-and-signed.md#in-which-order).

## How long it may take

| What                       | Limit      |
| -------------------------- | ---------- |
| Until the answer begins    | 30 seconds |
| The part with `writes`     | 5 seconds  |
| A question to the database | 5 seconds  |

## Coming from NestJS

| NestJS, in its order | Here                                                          |
| -------------------- | ------------------------------------------------------------- |
| Middleware           | A [rule](./around.md) with code                               |
| Guards               | `from`, `roles`, the right to the `action`                    |
| Interceptors, before | A rule, before `next`                                         |
| Pipes                | `params`, `query`, `body`                                     |
| The handler          | `handle`                                                      |
| Interceptors, after  | A rule, after `next`                                          |
| Exception filters    | Nothing. Every error has [one form](../core/routes.md#errors) |

## Related

- [Routes](../core/routes.md) · [Rules around routes](./around.md) · [Load before a route](./load.md)
