# Rules around routes

`around` writes one rule for many routes: who gets in, how often, or code that runs before and after them. It holds for a route that somebody adds next year, too.

```ts title="routes/rules.ts"
import { around } from "@unpublished/sdk";

export const internal = around("/internal/*", { roles: ["accountant"], limit: "60 per minute" });
```

```ts title="routes/report.ts"
import { route } from "@unpublished/sdk";

export const report = route("GET /internal/report", {
  handle: async ({ data }) => ({ invoices: await data.invoice.count() }),
});
```

Nothing below `/internal/` can be called by anybody else now, whatever the route itself says. Export the rule from a file in `routes/`.

## Which routes

| You write            | It holds for                                       |
| -------------------- | -------------------------------------------------- |
| `"/internal/*"`      | `/internal` and everything below it                |
| `"/invoices/:id/*"`  | The same, for each invoice. `params.id` says which |
| `"POST /invoices/*"` | Only this method                                   |
| `"*"`                | Every route of your app                            |

**The ready-made addresses below `/api/v1` are not among them,** and neither are those below `/.auth/`. What people may do there is said by their [roles](../core/routes.md#who-may-call-it). A rule with `roles` or `limit` for such an address, or for one above it such as `*`, stops the start, so nobody believes that it holds.

## With code

```ts title="routes/timing.ts"
import { around } from "@unpublished/sdk";

export const timing = around("*", async ({ route }, next) => {
  const start = performance.now();
  const answer = await next();
  answer.headers["server-timing"] = `app;dur=${Math.round(performance.now() - start)}`;
  console.log(route.method, route.address, answer.status);
});
```

`next` runs the route and gives its answer: `status`, `code` if it was refused, `headers`, which you can change, and `value` if it is JSON. It never throws, so this rule sees refusals and errors too.

| Your rule                         | Then                                               |
| --------------------------------- | -------------------------------------------------- |
| Calls `next` and returns nothing  | The answer goes on as it is, with your headers     |
| Returns a value after `next`      | Your value takes the place of the answer           |
| Returns a value without `next`    | That is the answer, and the route does not run     |
| Calls `refuse("…")` before `next` | 409 with your sentence, and the route does not run |

A rule that refuses:

```ts title="routes/closed.ts"
import { around, refuse } from "@unpublished/sdk";

export const closed = around("POST /invoices/*", async ({ now }, next) => {
  const day = new Date(now).getUTCDay();
  if (day === 0) {
    refuse("The books are closed on Sundays.");
  }
  await next();
});
```

**Refuse before `next`, and never after it.** By then the route has saved its change, and "no" would be untrue. The caller then gets `system.outcome_unknown`.

## What it gets

| Name        | What it is                                                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `route`     | `method` and `address`, as they stand in your code. So nobody's input gets into your log                                                      |
| `params`    | The parts of the address of the rule, as texts                                                                                                |
| `who`       | `{ id, name }` of the member. Nothing for a token, and on most open routes                                                                    |
| `data`      | The records that the caller may see, only to read. Nothing on an open route                                                                   |
| `can`       | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do). On an open route the answer is no |
| `workspace` | The ID of the company                                                                                                                         |
| `now`       | When the request came, as an ISO text                                                                                                         |
| `use`       | Gives a [service](../core/services.md)                                                                                                        |

It cannot change what was sent, and it cannot hand anything on to the route. For that, there is [`load`](./load.md).

**Never put `roles` around an open or a signed route.** Nobody is signed in there, so everybody gets 401: also a member with the role, and also Stripe. So the app does not start with such a rule, and names the routes. Keep such routes at an address of their own, such as `/webhooks/`, outside of the rule.

## In which order

From the outside in: the files by their name, and in a file from top to bottom. The answer goes back the other way. In one rule, `roles` come first, then `limit`, then your code.

A rule runs after the sign-in and before the right to the route: see [how a request runs](./how-a-request-runs.md). It runs once, also if a change is tried again, and it is not part of the transaction.

`npx fw-dev routes` lists all routes, and with an address the rules around it:

```sh
npx fw-dev routes "GET /internal/report"
```

## Options

`around(address, options, code)`. Give options, code or both.

| Option  | Type                       | Default               | What it does                                   |
| ------- | -------------------------- | --------------------- | ---------------------------------------------- |
| `roles` | list of roles              | everybody             | Only members with one of them get past it      |
| `limit` | `"10 per hour"`            | none                  | How often, for all routes of the rule together |
| `by`    | `"company"`, or a function | each caller by itself | Who counts together: see [Limits](./limits.md) |

## Errors

All of these stop the start, but the last:

| `code`                 | When                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `around.closes_open`   | A rule with `roles` covers open or signed routes, which nobody could call then                      |
| `around.fits_nothing`  | There is no route at this address. It names the closest. Without `roles`, it is a warning           |
| `around.not_covered`   | The rule would not hold for an address that it seems to hold for, such as `/api/v1`                 |
| `around.invalid`       | Something in the rule is wrong, such as a `limit` that cannot be read                               |
| `around.cache_ignored` | In the log of development: a rule set `Cache-Control` for a route with a sign-in. It does not count |

## Coming from NestJS

| NestJS                                          | Here                               |
| ----------------------------------------------- | ---------------------------------- |
| `consumer.apply(Logger).forRoutes("internal")`  | `around("/internal/*", code)`      |
| `@UseGuards()` on each controller               | `around("/internal/*", { roles })` |
| An interceptor with `next.handle().pipe(tap())` | `await next()`                     |
| `app.useGlobalInterceptors()`                   | `around("*", code)`                |
| `@SkipThrottle()`                               | Give the rule a narrower address   |

## Related

- [Limits](./limits.md) · [Load before a route](./load.md) · [Hooks](../core/hooks.md): around a change, wherever it comes from
- Reference: [`fw-dev routes`](../reference/cli/routes.md)
