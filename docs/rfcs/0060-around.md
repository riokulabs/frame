# RFC 60: One rule around many routes

Status: accepted

Stories: S-109.7, S-108.5, and the limits of S-109.4

Decisions used: AUT-01, CON-01, CON-16, SHR-01

## What a developer writes

**Who may, and how often,** for everything below an address, also for what is added later:

```ts
// routes/around.ts
export const internal = around("/internal/*", {
  roles: ["owner"],
  limit: "60 per minute",
});
```

**Own code around every request:**

```ts
export const timing = around("*", async ({ route, log }, next) => {
  const start = performance.now();
  const answer = await next();
  log.info("answered", { route: route.address, status: answer.status, ms: performance.now() - start });
});
```

**A check before a route that exists already,** because the schema or a plugin brings it (once slice 9 of [RFC 58](./0058-routes.md) is built):

```ts
export const officeHours = around("DELETE /api/v1/invoices/:id", async ({ now }, next) => {
  if (isNight(now)) refuse("Invoices are deleted during the day.");
  await next();
});
```

**A value that many routes need,** loaded once and known to the editor:

```ts
const project = load("project", {
  params: ["project"],
  get: ({ params, data }) => data.project.get(params.project),
});

export const summary = route("GET /projects/:project/summary", {
  load: [project],
  handle: ({ project, data }) => data.invoice.count({ project: project.id, status: "open" }),
});
```

The first of these in NestJS, from its documentation and not run:

```ts
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride(ROLES_KEY, [context.getHandler(), context.getClass()]);
    return !roles || roles.includes(context.switchToHttp().getRequest().user.role);
  }
}

@Controller("internal/reports") // and the same three lines on every other controller below /internal
@UseGuards(AuthGuard, RolesGuard, ThrottlerGuard)
@Roles("owner")
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class ReportsController {}
```

There, whoever adds a controller has to think of these lines. NestJS also has middleware, guards, interceptors, pipes and filters, each with a place of its own in the order. Here it is one function around the route.

## How it works

- **When.** After the caller and the company are known, and before the right to the route is checked (step 4 of [RFC 58](./0058-routes.md)). So a rule can refuse more, and nobody whom it lets pass is spared the checks that follow.
- **Order.** From the outside in: the files by their path, in a file from top to bottom, and the answer goes back the other way. So a `timing` in the first file also sees what a later rule refuses. One rule can have both, `around(address, { roles, limit }, code)`: its own `roles` come first, then its `limit`, then its code. The command `routes` shows all routes, and `routes "GET /projects/:project/summary"` the rules of one, in this order.
- **What it covers.** `/internal/*` is `/internal` and everything below, however deep. `*` is everything. A method in front narrows it, and `GET` stands for `HEAD` too. What counts is the address that somebody asked for, without the prefix of the app and the part that names a company. So a route `/:area/list` is covered too when somebody asks for `/internal/list`. The rule compares the same decoded parts of the address that the router uses, so another spelling, such as `/%69nternal/list`, does not get past it.
- **What it does not cover.** The addresses of the framework: `/.ready`, `/.live`, `/.auth/` and the link in development.
- **A route that a plugin brings is reached by rules like one of the app.** What a plugin answers by itself, such as `rest` below `/api/v1`, is not a route yet. Until slice 9 of [RFC 58](./0058-routes.md), no rule reaches these addresses, and nobody may believe that one does. A rule for such an address stops the start. So does one with `roles` or a `limit` for an address above it, such as `*`. One with code alone starts, and the start and the check name the addresses for which it does not run. This also holds for an address that is extended. One that `replace` has taken over is a route of the app, and rules reach it.
- **A rule that fits no route is named** by the check and the start, with the nearest address that there is: another spelling, `/*` that is missing, or the same address with another method. One with `roles` stops the start (`around.fits_nothing`), and then all of them are named at once. Without such a one, they are warnings. A route of a plugin counts also while the app has not opened it. `*` and `POST *` wait for the first route in silence.
- **What it gets.** What a reading route gets, but not the body: `who`, `workspace` (the ID of the company), `data` with the rights of the caller, `log`, `now`, `use`, `params` as texts, by the names in the address of the rule, and `route` with the method, the address and the action. `route.address` is what stands in the code, such as `/invite/:token`, and never what somebody typed. So it can go into a log. On an open route there is no `data`.
- **What it can do.** Refuse, answer in place of the route by returning a value, or call `next`. The answer has `status`, `headers`, which it can change, and `value` if it is JSON. Returning nothing after `next`, or returning what `next` gave (`return next()`, as in Hono or Koa), passes that answer on. Any other value takes its place. A rule cannot change what was sent: for that, `replace` the route.
- **Refuse before `next`, not after it.** By then the route has run, and "no" would be untrue. A `refuse` after `next` counts like any other error there. **So does an answer that says no in place of a yes:** if the route is no `GET` or `QUERY`, has answered with less than 400, and has run or gave the saved answer to a repeat key (RFC 23 rule 41), and the rule then returns a status from 400 on or adds a header that cannot be sent, the caller gets `system.outcome_unknown`. Once the function of the rule has ended, `next` runs nothing any more.
- **A rule that answers by itself** does it before the right to the route is checked. So what it gives has to be meant for everybody who gets this far. It is no place to keep answers of a route: Tom would get what only Ana may read.
- **`Cache-Control` from a rule** counts only for open routes that do not ask who is signed in. Everywhere else `no-store` stays, whatever a rule for `*` says, and the log in development tells it. Only the route itself can say something else about its own answer.
- **`next` never throws.** If the route refuses or fails, or the request is broken off, it gives that answer like any other, with its `status` and `code`, such as `access.denied`. So `timing` above writes a line without a `try`, also for a refusal. What never gets as far as the rules has a line in the log of the framework alone: nobody signed in, an unknown company, a wrong signature, too many requests to an open route, or a token that may only read at a route that may change something. The rule does not get the error itself: that stands in the log with the number of the request.
- **`load`** runs right before the handler, when what was sent is valid, in the order of the list. In a route that changes something, it is inside the transaction, and runs again with the handler after a conflict. Its result is in the object of the handler under its name. A name that is there already, such as `who`, `data` or `params`, or two of one name, is a problem in the check.
  - **It has the rights of the handler:** those of the caller, with `runsAs` those of that role, in a route of a plugin those that both have, and in an open route without `runsAs` none. So the same `load` can find a record in one route and not in another.
  - **It only reads,** also in a route with `writes`, and also through a service that it uses. Whoever reads the word `load` in a route may trust that no record is changed there. What a client of another service does, such as one for payments, the framework cannot see: that does not belong in a `load`.
    - **It locks nothing:** its `data` is that of a route that reads, without `lock`, so the same `load` fits every route. In a route with `writes`, somebody else can therefore change the record between `load` and the handler. Saving that record is safe, because the handler gives the `version` that was loaded, and a newer one is a conflict (RFC 24 rule 14). **Whoever decides something else by it,** such as whether an invoice still has to be paid, reads it in the handler with `get(id, { lock: true })` and decides by that answer.
  - **It gets `params`, `data` and `use`,** and in `params` only the names that it lists, as texts, like a rule. The route has checked them before. A route whose address lacks one does not compile, and does not start. It does not get what another `load` gave, so the order of the list only says which refusal comes first. More can be added later, less cannot.
  - **If it refuses or throws, that is the answer,** and neither the next one nor the handler runs. `data.project.get` does so for a record that is not there or that nobody may see. A `load` that gives `undefined`, such as with `findOne`, goes on, and its type says so to the handler.
  - **It counts as code of the route** ([RFC 36](./0036-answering-requests.md) rule 38, [RFC 64](./0064-fair-turns.md) rule 20). It does not run if a rule answers by itself, for somebody without the right to the route, for a saved answer to a repeat key, or for a signed message that is refused, ignored or came before.
  - **It belongs to the routes that list it,** and needs no export of its own.

## Limits

A limit counts for each member, for each token by itself, and for each sender where nobody is signed in. A sender is what it is for passwords: the address behind the proxies that the operator named, and of IPv6 the first 64 bits ([RFC 52](./0052-counting-tries.md)). `by` counts something else together:

```ts
export const exports = around("/exports/*", { limit: "10 per hour", by: "company" });
export const perInvoice = around("/invoices/:invoice/*", { limit: "60 per hour", by: ({ params }) => params.invoice });
```

- **Companies never share a count.** The company is part of every key, whatever `by` gives, but for the one count of an open route below. If `by` gives nothing, the request counts for its caller, as without `by`. With `by: "company"` on an open route, a member whom the route knows by `who: "optional"` counts for their company, and everybody else for their sender: all strangers together are no company.
- **All routes of a rule share its count.** A route can have a `limit` of its own beside it, and both hold.
- **An open route has 60 per minute for each sender,** each route by itself, unless the route has a `limit` of its own. This count has no company in its key, also if it is a `limit` of the route: it is looked at before the company is looked up, so a sender has it once for all companies of an app. A limit in a rule comes on top and never takes its place. This one is looked at before all rules, so one stranger cannot use up what a rule gives to a whole company. Its place is never given back. Otherwise, a stranger who is over the limit of a rule could go on without end, and each time the code of the outer rules would run. A signed route has none, but messages with a wrong signature count, 60 per minute for each sender and route.
- **Over the limit:** `limit.exceeded` with 429, and `Retry-After` says when the next request can succeed.
- **A limit lets a repeat of what is saved pass.** Somebody who is signed in sends a request with a repeat key to a route with `writes`, and a limit would refuse it. Then the app looks at the key first, with the wait of RFC 23 rule 40. Before that, it looks at the right of the caller, as before a count that `by` shares, and checks the input.
  - **The same request is saved already, or is being saved, so that its key is taken:** this limit lets it pass without a place, and so does every limit further in. From there, all is as at every repeat. The code of this rule and all rules further in run, so they can still take something out of the answer, or refuse. At the end, the route gives what was found: the saved answer, `request.in_progress` or `request.replay_unavailable`. The code of the route never runs for such a request, also if the key has ended in the meantime.
  - **Anything else,** also no right, a wrong input or a key that belongs to another request: `limit.exceeded`. Nothing of this request is saved.
  - **`Retry-After` is at most 600 seconds then,** also if the next place becomes free later. The look can find nothing although the same request is saved soon: the first one can still be in a rule or a hook, on this server or on another one, or the database did not answer. Whoever comes back after ten minutes finds what is saved, long before the key ends after 24 hours.
  - **At most 60 such looks per minute for each caller.** Beyond that, it is `limit.exceeded` without a look, and `Retry-After` says when the next look is possible. So nobody keeps the database at work with invented keys.
  - **At most 10 requests per hour pass this way for each caller,** over all limits, routes and keys together. Beyond that, it is `limit.exceeded`, also for what is saved, and `Retry-After` is at most 600 seconds. The code of a rule runs for each request that passes, and it can cost money. Whoever lost an answer needs one or two tries. If they have used up their ten, they still get it an hour later, long before the key ends.
  - On an open route, nobody is signed in, so no limit looks at a key there.

  So whoever repeats a request whose answer was lost hears at once that it is saved. If they had to wait for a place, their key could have ended by then, and they would pay twice: a place of "1 per day" can take 25 hours to become free, and somebody else can take it. A look costs up to two short transactions.
- **What counts.** A request takes its place in each count at once, when the limit is looked at. So of 50 exports that arrive together at one server, 10 pass "10 per hour". It gives the place back in one case only: another limit refuses it, and no code of a rule has run since it took the place. Then it counts nowhere but in the count of an open route.
- **Once code of a rule has begun, all places that the request has by then stay taken.** A function in `by` is such code too. So "10 per hour" on a rule that asks a paid service holds for that service, also if the route behind it refuses each request because of "5 per day". Only repeats of what is saved come on top, at most 10 per hour for each caller.

  Everything else counts, also input that is not valid, a record that is not found, and a `refuse` in a rule, in `load` or in the handler. So a limit by invoice also stops somebody who tries codes for it.
- **The right comes before a count that `by` shares.** Before the app asks the function in `by`, and before the request takes its first place in such a count, it looks whether the caller may call the route: the `roles` of every rule around it, those of the route, and the right to its action. Whoever may not hears that at once. So Ben, who may not export, uses up nothing of his company, also while he keeps asking. If the place were taken first and given back afterwards, a hundred of his requests at once would hold every place while his rights are looked up. In a limit without `by`, his requests count for him alone. Of two limits, the one for each caller belongs outside, before the one that many share. Otherwise, somebody who is over their own limit still takes places of the others, and keeps them if code of a rule has run in between.
- **How it counts.** In the memory of each server, in a window that slides, by the time of the database. Once a second, each server that counted something sends two small statements: one adds what is new, one reads all counts that changed since it last looked, also those of callers that it has not seen. So a request costs no statement, and what reaches several servers within the same second can pass the limit.
- **Limits per hour or longer** ask the database once when a server sees a caller for the first time in a window, before it decides. Otherwise ten exports on one server and ten on the next would pass "10 per hour". So a restart gives nobody a new limit either.
- **If the database does not answer,** or the app has none, each server counts for itself. A limit never stops a request because counting failed.
- **Passwords do not count this way.** Their tries stay exact ([RFC 52](./0052-counting-tries.md)).
- **Memory:** at most 100,000 callers for each server. Beyond that, those that were quiet longest are forgotten. The table holds no address and no ID, but a hash with a key.

## What we decided

| Question                                          | Answer                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A rule throws before the route ran?               | `system.unexpected`, and nothing has changed                                                                                                                                                                                                                       |
| A rule throws or refuses after `next`?            | `system.outcome_unknown` if the route is no `GET` or `QUERY` and had begun, or gave the saved answer to a repeat key, so that nobody takes it for "nothing happened". With the same repeat key, a second try gives the first answer. Otherwise `system.unexpected` |
| Why not inside the transaction?                   | A change can run three times after a collision. A rule runs once, and nobody holds a lock while it works. What has to be saved together stands in the route, a hook or `extend`                                                                                    |
| A rule forgets `next`, or calls it twice?         | Without `next`, a refusal or an answer, it is `system.unexpected`: a request must not end in silence. A second call of `next` gives a promise that is rejected with a `TypeError`, and so does one after the rule has ended. These are the only exceptions         |
| `roles` around an open route?                     | A problem in the check: nobody could ever pass                                                                                                                                                                                                                     |
| A rule that fits no route?                        | It is often a typing mistake, so the check and the start name it, with the nearest address. One with `roles` stops the start: it would protect nothing. `*` and `POST *` have no address that could be wrong, and wait for the first route                         |
| An action that can be run in another way as well? | The rule does not hold there. The check names the action, the other way and the rule. A route of the app runs only at its address by default                                                                                                                       |
| Can a plugin bring rules?                         | No. They come from the app alone                                                                                                                                                                                                                                   |
| Why can a rule not add values to the handler?     | The editor could not know them, because a rule fits by address. `load` stands in the route, so its type is known, and a missing parameter is an error while writing                                                                                                |

## What it costs

- A rule around `*` runs for every request. Which rules can fit a route is worked out at the start, so a route without one pays nothing.
- Two small statements a second for each server that counted something, one more for each caller of a long limit, and a table that is emptied by itself.
- Somebody can write a slow rule. Its time counts in the 30 seconds of the request, and the log in development shows it.

## Order of building

|     | Slice                                                                                              | Needs        |
| --- | -------------------------------------------------------------------------------------------------- | ------------ |
| 1   | `around` with own code and `roles`, as a kind of the registry. The order, and the command `routes` | RFC 58, 2    |
| 2   | `limit`, first for each server alone. The 60 of an open route                                      | 1            |
| 3   | The comparison between servers through the database                                                | 2            |
| 4   | `load`                                                                                             | RFC 58, 2    |
| 5   | The checks: a rule that fits nothing, `roles` around an open route, actions with other ways        | 1, RFC 58, 5 |

**Tried:** the types of `around`, `limit` and `load` with TypeScript 7. **Not tried:** the counting, and what a rule costs in time.

Rules around jobs and events come with work that happens later, with the same function.

## Changes

- 2026-12-25, rules reach the routes that a plugin brings, and not what it answers by itself.
- 2026-12-25, the limit of an open route counts a sender once for all companies.
- 2026-12-25, `load`: whose rights it has, that it only reads and locks nothing, what it gets, and what happens if it finds nothing.
- 2026-12-26, a rule that fits no route: with `roles` it stops the start, and before it was to be a warning. It would protect nothing, and only the address says so.
