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

**A check before a route that exists already,** because the schema or a plugin brings it:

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
- **Order.** From the outside in: the files by their path, and in a file from top to bottom. The answer goes back the other way. `roles` come before `limit`, and `limit` before own code. The command `routes` shows all routes, and `routes "GET /projects/:project/summary"` the rules of one, in this order.
- **What it covers.** `/internal/*` is `/internal` and everything below, however deep. `*` is everything. A method in front narrows it, and `GET` stands for `HEAD` too. What counts is the address that somebody asked for, without the prefix of the app and the part that names a company. So a route `/:area/list` is covered too when somebody asks for `/internal/list`. The rule compares the same decoded parts of the address that the router uses, so another spelling, such as `/%69nternal/list`, does not get past it.
- **What it does not cover.** The addresses of the framework: `/.ready`, `/.auth/` and the link in development.
- **What it gets.** What a reading route gets, but not the body: `who`, `workspace`, `data` with the rights of the caller, `log`, `now`, `use`, `params` as texts, and `route` with the method, the address and the action. `route.address` is what stands in the code, such as `/invite/:token`, and never what somebody typed. So it can go into a log. On an open route there is no `data`.
- **What it can do.** Refuse, answer in place of the route by returning something, or call `next`. The answer has `status`, `headers`, which it can change, and `value` if it is JSON. It cannot change what was sent: for that, `replace` the route.
- **Refuse before `next`, not after it.** By then the route has run, and "no" would be untrue. A `refuse` after `next` counts like any other error there.
- **A rule that answers by itself** does it before the right to the route is checked. So what it gives has to be meant for everybody who gets this far. It is no place to keep answers of a route: Tom would get what only Ana may read.
- **`Cache-Control` from a rule** counts only for open routes that do not ask who is signed in. Everywhere else `no-store` stays, whatever a rule for `*` says, and the log in development tells it. Only the route itself can say something else about its own answer.
- **`next` never throws.** If the route refuses or fails, or the request is broken off, it gives that answer like any other, with its `status` and `code`, such as `access.denied`. So `timing` above writes a line for each request without a `try`. The rule does not get the error itself: that stands in the log with the number of the request.
- **`load`** runs right before the handler, when what was sent is valid, in the order of the list. In a route that changes something, it is inside the transaction. Its result is in the object of the handler under its name. A name that is there already, such as `who`, `data` or `params`, or two of one name, is a problem in the check.

## Limits

A limit counts for each member, for each token by itself, and for each sender where nobody is signed in. A sender is what it is for passwords: the address behind the proxies that the operator named, and of IPv6 the first 64 bits ([RFC 52](./0052-counting-tries.md)). `by` counts something else, such as the company:

```ts
export const perCompany = around("/exports/*", { limit: "10 per hour", by: ({ workspace }) => workspace.id });
```

- **All routes of a rule share its count.** A route can have a `limit` of its own beside it, and both hold.
- **An open route has 60 per minute for each sender,** unless the route itself has a `limit`. A limit in a rule comes on top and never takes its place. The limit for the sender is looked at first, and what it refuses counts nowhere else. So one stranger cannot use up what a rule gives to a whole company. A signed route has none, but messages with a wrong signature count in those 60.
- **Over the limit:** `limit.exceeded` with 429, and `Retry-After` says when the next request can succeed. A refused request does not count.
- **How it counts.** In the memory of each server, in a window that slides. Once a second, each server adds what is new to the database in one statement, and reads what the others have. So a request costs no statement. What reaches several servers within the same second can pass the limit.
- **If the database does not answer,** or the app has none, each server counts for itself. A limit never stops a request because counting failed.
- **Passwords do not count this way.** Their tries stay exact ([RFC 52](./0052-counting-tries.md)).
- **Memory:** at most 100,000 callers for each server. Beyond that, those that were quiet longest are forgotten. The table holds no address and no ID, but a hash with a key.

## What we decided

| Question                                          | Answer                                                                                                                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A rule throws before the route ran?               | `system.unexpected`, and nothing has changed                                                                                                                                                                             |
| A rule throws or refuses after `next`?            | `system.outcome_unknown` if the route had begun and is no `GET` or `QUERY`, so that nobody takes it for "nothing happened". With the same repeat key, a second try gives the first answer. Otherwise `system.unexpected` |
| Why not inside the transaction?                   | A change can run three times after a collision. A rule runs once, and nobody holds a lock while it works. What has to be saved together stands in the route, a hook or `extend`                                          |
| A rule forgets `next`, or calls it twice?         | Without `next`, a refusal or an answer, it is `system.unexpected`: a request must not end in silence. A second call of `next` throws a `TypeError`, the one exception                                                    |
| `roles` around an open route?                     | A problem in the check: nobody could ever pass                                                                                                                                                                           |
| A rule that fits no route?                        | A warning in the check. It is often a typing mistake                                                                                                                                                                     |
| An action that can be run in another way as well? | The rule does not hold there. The check names the action, the other way and the rule. A route of the app runs only at its address by default                                                                             |
| Can a plugin bring rules?                         | No. They come from the app alone                                                                                                                                                                                         |
| Why can a rule not add values to the handler?     | The editor could not know them, because a rule fits by address. `load` stands in the route, so its type is known, and a missing parameter is an error while writing                                                      |

## What it costs

- A rule around `*` runs for every request. Which rules can fit a route is worked out at the start, so a route without one pays nothing.
- One small statement a second for each server that counted something, and a table that is emptied by itself.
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
