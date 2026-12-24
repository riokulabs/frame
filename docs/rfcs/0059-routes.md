# RFC 59: Routes

Status: accepted

Stories: none yet. The example product, a service for invoices, brings them

Decisions used: AUT-01, BEH-01, BEH-19, CON-02, CON-03, CON-07, CON-16, TEN-07

Decisions added or changed: CON-01 ([ADR 9](../decisions/adr/0009-routes-written-by-hand.md))

## Summary

A developer writes a function for an address. Who asks, for which workspace and what they may see is settled before it runs, so it cannot be forgotten. A route that changes records says so with `writes`. It then is an action with an address: all of it is saved or nothing, the history has it, and nobody may call it until a role allows it.

The app can also change, replace and remove addresses that its schema or a plugin brings. This needs [RFC 58](./0058-the-core-as-a-handler.md).

## Example

The invoicing service shows a project with what is still unpaid:

```ts
// routes/project-summary.ts
import { id, route } from "@scope/sdk";

export const summary = route("GET /projects/:project/summary", {
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const { records } = await data.invoice.find({ where: { project: project.id, status: "open" } });
    return { name: project.name, unpaid: records };
  },
});
```

The same in NestJS, written from its documentation and not run. The guard and the tables are the app's own as well:

```ts
@Controller("orgs/:orgId/projects")
@UseGuards(MembershipGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get(":id/summary")
  summary(@Param("orgId", ParseUUIDPipe) orgId: string, @Param("id", ParseUUIDPipe) id: string) {
    return this.projects.summary(orgId, id);
  }
}

@Injectable()
export class ProjectsService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async summary(orgId: string, id: string) {
    const [project] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.orgId, orgId)));
    if (!project) throw new NotFoundException();
    const unpaid = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.projectId, id), eq(invoices.orgId, orgId), eq(invoices.status, "open")));
    return { name: project.name, unpaid };
  }
}

@Module({ controllers: [ProjectsController], providers: [ProjectsService] })
export class ProjectsModule {}
```

There, `orgId` has to stand in every query. Forgotten once, one company reads the invoices of another. Here, there is nothing to forget: for Eve of another company, `data.project.get` finds nothing, and she gets 404.

A route that changes something:

```ts
export const send = route("POST /invoices/:invoice/send", {
  action: "invoice.send",
  writes: ["invoice"],
  params: { invoice: target("invoice") },
  body: { note: string({ max: 500 }) },
  async handle({ params, body, data, emit, refuse }) {
    const invoice = await data.invoice.get(params.invoice);
    if (invoice.status !== "draft") throw refuse("This invoice was sent already.");
    await data.invoice.update(invoice.id, { status: "open", note: body.note });
    emit("invoice.sent", invoice.id);
  },
});
```

One that a stranger calls. Stripe has no account here:

```ts
export const paid = route("POST /webhooks/stripe", {
  from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
  body: unchecked<StripeEvent>(), // a type of the app
  workspace: ({ body }) => body.data.object.metadata?.workspace,
  once: ({ body }) => body.id,
  runsAs: "payments",
  action: "invoice.pay",
  writes: ["invoice"],
  async handle({ body, data }) {
    if (body.type !== "invoice.paid") return;
    await data.invoice.update(body.data.object.metadata.invoice, { status: "paid" });
  },
});
```

And addresses that are there already, because the schema has `invoice`:

```ts
export const withPdf = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer }) => ({ ...answer, pdf: `/invoices/${params.id}/pdf` }),
});
export const noDelete = remove("DELETE /api/v1/invoices/:id");
```

## Rules

### Where routes stand

1. The folder `routes/` is loaded like `actions/` (RFC 20 rules 11 to 14, 16 and 17). Each export is what `route`, `extend`, `replace` or `remove` gives. Anything else gives `route.invalid`.
2. What one of the four makes while a file there is loaded, and no file exports, gives `route.invalid` at that file.
3. A plugin has its routes in `routes` of its code, and lists the address of each under `routes` of its manifest. A difference gives `plugin.manifest_mismatch`. It can use `route` alone, not the other three.
4. Mistakes in routes are found together with those in actions, all in one run, by `check` and at the start.
5. `app.routes` lists every address: method, path, from whom, the action, the owner, and the file.

### Addresses

6. An address is a method, a space and a path. The methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE` and `QUERY`.
7. A path is written as it is called. Nothing is put in front of it but `/w/<name>` (RFC 36 rule 14) and `core.basePath` (RFC 58).
8. A part of a path is fixed, or `:name` for exactly one part, or at the end `*name` for one or more parts. A fixed part has letters, digits, `-`, `_`, `.` and `~`, and capitals count. A name is one of S-020, and stands once in a path.
9. The first part does not begin with a dot, and is not `w`. `/` alone is allowed, and then takes the place of the page of RFC 31 rule 14.
10. Two routes with the same method, whose paths differ in nothing but names, give `route.taken`, with both places. This counts the addresses of edges too.
11. If several paths fit a request, they are compared part by part from the left: a fixed part wins over `:name`, and that over `*name`. The order of files never counts.
12. `HEAD` goes where `GET` goes, unless there is no such route. `OPTIONS` belongs to `http` (RFC 36 rule 21).
13. A path that fits with other methods alone gives `request.wrong_method`, and `Allow` names them.
14. What fits no route goes to the edge whose address it begins with, as before.

### Who may call it

15. `from` is absent, `"anyone"`, or what `signed` gives.
16. Without `from`, a route is for members: a request passes all checks of RFC 36 rule 12 before any code of the route runs.
17. Without `from` and without `writes`, every member of the workspace may call it. What they get of records goes by their rights all the same (rules 36 and 37).
18. With `from: "anyone"`, steps 5 and 6 are left out, and in step 7 only the workspace has to exist. The request counts as nobody's, also if it brings a sign-in or a token: neither is looked at. So another website gains nothing by using the browser of a member.
19. In development, a request for an open or signed route needs no cookie of the link (RFC 31 rule 15). Its `Host` still has to be right.
20. If nobody can sign in to an app, because it has no collection and no provider of `core.auth`, a route without `from` gives `route.nobody_can_call`. Its fix is `from: "anyone"`.
21. An open or signed route of a plugin is closed until the app names its address in `mayOpen` of `app.config.json`, under the name of the package. Until then the address is unknown, and the start gives the warning `route.not_opened`. An entry that fits none gives `app.invalid_config`.
22. In production, the log has one entry `route.open` at the start, with the addresses of all open and signed routes.

### Signed requests

23. `signed(scheme, { secret })` checks the bytes of the body as they came, before anything reads them as JSON. If it does not fit, the answer is `auth.signature_invalid`, and nothing says why. The log says it.
24. `secret` is a reference as in RFC 10 rule 27, or a list of them, of which one has to fit. So a secret can be changed without a gap. One that cannot be read stops the start as any other secret does.
25. There are three schemes: `standard` (Standard Webhooks), `stripe` and `github`. An app writes others with `signature`.
26. `standard` and `stripe` refuse a time that is more than 5 minutes away from now. `github` sends none.
27. Signatures are compared with `timingSafeEqual`.
28. `workspace` gives the ID of the workspace as a text, or `{ name }`. It is allowed with `signed` alone: from anybody else, a body would choose whose records are changed. It runs after rule 23.
29. If `workspace` gives `undefined`, the answer is 204 and nothing runs. The log has `route.passed_over`. If it throws, the answer is `request.invalid`, and the log has the error.
30. Without `workspace`, the workspace is found as in RFC 36 rules 13 and 14.
31. `once` gives the repeat key from the request, a text of 1 to 190 characters. Something else gives `request.invalid`. It needs `writes`, and is allowed with `signed` alone.
32. A key of `once` is kept for 7 days, because senders repeat for days. It is compared alone, without the body: some senders change a detail of the body when they send it again. The first answer is given again.

### Reading

33. A route without `writes` runs outside a transaction, and each question reads for itself.
34. It has no `emit`, and its `data` can only read. Writing there throws `route.not_a_change`, and the types do not have it.
35. With another method than `GET`, it has `run`, which runs an action in a transaction of its own, with all its checks. This is the place for work with another server between two changes.
36. For a member, `data` has their rights (RFC 24, 27).
37. With `from`, `data` has the rights of the system role that `runsAs` names, as in RFC 22 rule 21. Without `runsAs`, there is no `data` and no `run`: the types do not have them, and using them throws `route.nobody`.
38. A route for members may have `runsAs` only with `writes`, where it means the same as for an action.

### Changing

39. A route with `writes` is an action (RFC 14, 23), and `action` is its name. It stands in the catalog with all others: hooks, roles, history and dry runs work as for one written with `defineAction`.
40. Its input is `params`, `query` and `body` together. A name that stands in two of them gives `route.invalid`. Whoever runs it by its name gives them in one object, and `handle` gets them apart.
41. A member needs a grant for the action, as for any other. For an open or signed route, `from` takes the place of this grant. Everything else holds for its role: the right to read, and every restriction.
42. These may be left out: `summary`, which is then the address; `risk`, which is then `risky`; and `output`. In a route of the app, `calls` and `emits` too: then it may call and emit what it likes, and `more` of a dry run is true.
43. `target` in `params` is the target of the action. `If-Match` gives its version and `Idempotency-Key` the repeat key, as in RFC 37 rules 11 and 12.
44. The right to the action is looked at before the body is read.
45. `handle` runs in the transaction, so it can run up to three times, and has 5 seconds (RFC 23 rules 10 and 26). It gets everything read already. The guide says that calls to other servers do not belong there, and shows rule 35.
46. Without `output`, the answer may be any value of rule 52, up to 1 MB. A repeat gives it as it was, if the caller may still read the target. Otherwise it is left out.
47. It cannot give a `Response`: that could not be kept for a repeat. `reply` and `redirect` work.
48. `rest` gives no second address to an action that a route defines.
49. Without `handle`, `action` names an action that is there, as a text or as what `defineAction` gave. The route is one more address for it, and `writes` is not allowed. `params`, `query` and `body` then only say where each input stands: `params: ["invoice"]`. What is not named stands in the body.
50. An action whose body is read by a foreign schema, a form with files or raw bytes can be run through its route alone. By name, it gives `action.only_by_route`.

### What comes in

51. `params`, `query` and `body` each take one of these:
    - **Our types** (RFC 14), such as `{ page: integer({ min: 1 }) }`. An unknown name gives `input.invalid`, as CON-03 says. In `params` and `query`, a text is brought into its type as in RFC 37 rule 20. A name that stands twice behind the `?` is refused.
    - **A schema of another library** that follows [Standard Schema](https://standardschema.dev), such as Zod, Valibot or ArkType. We depend on none of them. In `query`, it gets a text for each name, and a list if a name stands twice. What it does with unknown names is its own matter.
    - For `body` alone: `form({...})`, which reads both kinds of HTML forms and may have `file()`; `bytes()`; `plainText()`; `stream()`; and `unchecked<T>()`, JSON of which only the type is claimed. `form`, `bytes` and `plainText` hold the whole body in memory.

    A part of the path without an entry in `params` is a text. `*name` is a list of texts. Something in the request that the route does not name, such as a `?page=2` without `query`, is refused for members and passed over with `from`.
52. **What goes out:**

    | `handle` gives                      | Answer                                                                                               |
    | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
    | A text                              | 200, `text/plain`                                                                                    |
    | `undefined`                         | 204                                                                                                  |
    | Another value                       | 200, JSON, with amounts, dates and records written as REST does. A field in `restricted` is left out |
    | `reply(value, { status, headers })` | The same, with these                                                                                 |
    | `redirect(to, status?)`             | 303, or 301, 302, 307 or 308                                                                         |
    | A `Response`                        | As it is, also in pieces. RFC 36 rule 29 holds for its headers                                       |

    What cannot be written as JSON, such as a function, a circle or `NaN`, gives `system.unexpected`, and the log has `route.answer_invalid` with the place in the value.
53. `redirect` takes a path of the app. An address of another website needs `{ outside: true }`. Otherwise a text from the request could lead people away.
54. `output` in our types is checked as in RFC 23 rule 42, for a reading route too.
55. `maxBytes` replaces `core.bodyLimit` for one route: up to 104,857,600 for what is held in memory, and any number for `stream()`. The body has 10 seconds, and 1 more for each 100,000 bytes that came.
56. `maxSeconds`, 1 to 600, replaces the 30 seconds of RFC 58 rule 36. With `writes` it is not allowed.

### What a function gets

57. Every function gets one object. These names mean the same in routes, actions and hooks, and a later design adds to them and renames none:

    | Name                      | What it is                                                                                  | Where                       |
    | ------------------------- | ------------------------------------------------------------------------------------------- | --------------------------- |
    | `params`, `query`, `body` | What came in, checked                                                                       | Routes                      |
    | `request`                 | A `Request`, also after the body was read                                                   | Routes                      |
    | `signal`                  | RFC 36 rule 28                                                                              | Routes                      |
    | `who`                     | `member`, the ID; `has(role)`; `kind`. With `from` it is `undefined`                        | Everywhere                  |
    | `workspace`               | `id` and `name`                                                                             | Everywhere                  |
    | `data`                    | The records                                                                                 | Everywhere, by rules 34, 37 |
    | `run`, `emit`, `newId`    | RFC 23                                                                                      | By rules 34, 35             |
    | `use`                     | RFC 8. The next design adds services of the app                                             | Everywhere                  |
    | `now`                     | When the request began                                                                      | Everywhere                  |
    | `log`                     | `info`, `warn` and `error`, each with a text and values. The number of the request is added | Everywhere                  |
    | `refuse`                  | Rules 60 to 62                                                                              | Everywhere                  |

58. `data` has one property for each collection: `data.invoice`, and `data["legal.hold"]` for one of a plugin. A name that there is not throws, and names the closest. The form `data("invoice")` goes away everywhere.
59. `request` has no cookie of a sign-in. It has `Authorization` in an open or signed route of the app alone. RFC 36 rule 27 holds for all other headers.
60. `refuse(text, options?)` ends the function: nothing is saved, and the caller gets the text with `action.refused` and 409. `options` may have an own `code` in the form `area.reason`, and a `status` of 400, 402, 403, 404, 409, 410, 422 or 429. An area of the framework gives `system.unexpected`, and the log says so.
61. `refuse.notFound(text?)` gives `data.not_found`, `refuse.forbidden(text?)` gives `access.denied`, and `refuse.invalid(field, text)` gives `input.invalid`.
62. `refuse` throws by itself, so nothing goes on after it. The compiler does not see that of a function that was taken out of an object. So all examples write `throw refuse(...)`.
63. An error that the code throws gives `system.unexpected` with the number of the request, and with `writes` `action.failed` (RFC 23 rule 34). An error of `data`, such as `data.not_found`, gives its own code.
64. When `handle` has ended, its object is closed as in RFC 23 rule 31. A stream that a `Response` holds may go on reading through `data` until it ends.

### Addresses that are there already

65. `extend`, `replace` and `remove` name an address of an edge or a plugin, written with its method and whole path. The names of its parts are free. One that is not there gives `route.unknown`, with the closest. One of the app itself gives `route.invalid`: change it where it stands.
66. For this, `describe` of an edge gives each pattern with its method, such as `GET /api/v1/invoices/{id}` (RFC 37 rule 27).
67. `extend` has `after`. It runs once an answer is there that is JSON and has a status of 200 to 299, and gives the value in its place. Status and headers stay.
68. `after` gets `params` as texts, `answer`, and what a reading route has. It cannot change the rights of the call, or see what the caller did not get.
69. If `after` throws, a reading answers as in rule 63. After a change, the answer goes out as it was, and the log has the error: the change is saved already, and "failed" would be wrong.
70. Several `extend` for one address give `route.taken`. One function shows what happens there.
71. `replace` takes the same as `route`. The address does not reach the edge or plugin any more.
72. `remove` makes the address unknown, and `Allow` no longer names it. The action itself stays, for other ways to it.
73. The description of the edge (RFC 37) leaves out what was replaced or removed. That counts as gone for `api accept`.

### Questions in code

74. In code, `where` may also be an object of fields and values, such as `{ project: project.id, status: "open" }`. It means that all of them are equal, as in `findOne` (RFC 27).
75. It is this short form if it has neither `field` nor `op`, `and`, `or`, `not` or another word of RFC 21 as a name. If the collection has a field with such a name, only the long form can ask for it.
76. From outside, the short form is `input.invalid` as before.

### Tests

77. In `testApp` (RFC 33), a member and `app` have `fetch(path, options?)`. It goes through `app.fetch` with a sign-in of that member, or without any. `json` in the options is sent as JSON.
78. Each scheme of rule 25 has `sign`, which gives the headers for a body. So a test sends a webhook without its sender.
79. The search for what one workspace can tell of another (RFC 33 rules 36 to 50) takes in every route for members, with the samples of rule 80.
80. `tests/samples.ts` may have a sample for an address. A route with an entry in `params` that is no `id` and has no sample counts as "untested", by name.

## Tables and types

`sys_request_key` (RFC 23) gets one column, and "older than 24 hours" there becomes "after `keep_until`". For a job it is empty, as rule 39 there needs:

```sql
"keep_until" timestamptz(3)
```

In `contracts`, and passed on by `sdk`. The types of `params` from the address, of rules 34, 37 and 57, and what rule 62 says of the compiler were tried with TypeScript 7:

```ts
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "QUERY";
export type Address = `${Method} /${string}`;
/** An object of our types, or a Standard Schema. */
export type Given = Shapes | StandardSchema;

export interface RouteCode<A extends Address, P, Q, B, W, F, R> {
  readonly params?: P; // only names that stand in the address
  readonly query?: Q;
  readonly body?: B;
  readonly output?: Shapes;
  readonly from?: F; // "anyone" | Signed
  readonly runsAs?: string;
  readonly workspace?: (sent: Sent<B>) => string | { readonly name: string } | undefined;
  readonly once?: (sent: Sent<B>) => string;
  readonly action?: string | ActionDefinition;
  readonly writes?: W;
  readonly calls?: readonly string[];
  readonly emits?: readonly string[];
  readonly summary?: string;
  readonly risk?: Level;
  readonly maxBytes?: number;
  readonly maxSeconds?: number;
  handle?(context: RouteContext<A, P, Q, B, W, F>): R | Promise<R>;
}
/** What `workspace` and `once` get. */
export interface Sent<B> {
  readonly body: Read<B>;
  readonly headers: Readonly<Record<string, string>>;
}
export function route(address, code): RouteDefinition<A, R>; // the type keeps the address and the answer
export function replace(address, code): RoutePart;
export function extend(address, code: { after(context: AfterContext): unknown }): RoutePart;
export function remove(address: Address): RoutePart;

export interface Refuse {
  (text: string, options?: { readonly code?: string; readonly status?: number }): never;
  notFound(text?: string): never;
  forbidden(text?: string): never;
  invalid(field: string, text: string): never;
}
export interface SignatureScheme {
  verify(sent: SentBytes, secret: string): boolean;
  sign(body: Uint8Array, secret: string, now: Date): Readonly<Record<string, string>>;
}
export interface SentBytes {
  readonly bytes: Uint8Array;
  readonly headers: Readonly<Record<string, string>>;
  readonly now: Date;
}
export function signature(scheme: SignatureScheme): SignatureScheme;
export const standard: SignatureScheme, stripe: SignatureScheme, github: SignatureScheme;
export interface RouteEntry {
  readonly method: Method;
  readonly path: string;
  readonly from: "members" | "anyone" | "signed";
  readonly action?: string;
  readonly owner: string; // "app", or the key of a plugin
  readonly file?: string;
}
```

`RouteContext` has the names of rule 57. The packages:

```
packages/core/contracts/src/routes/  route.ts  address.ts  given.ts  context.ts  signature.ts  refuse.ts
packages/core/routes/src/            index.ts  catalog.ts  match.ts  read.ts  write.ts  call.ts  extend.ts  signed.ts
```

`routes` is a new core package between `http` and `actions`. It knows neither a server nor SQL. `http` asks it for the route of an address, and calls it after the checks.

## Errors

| Code                     | Status | When                                         | What to do                                                                 |
| ------------------------ | ------ | -------------------------------------------- | -------------------------------------------------------------------------- |
| `route.invalid`          | start  | Rules 1, 2, 6 to 9, 28, 31, 38 to 56, 65     | What the message names, with the file and the export                       |
| `route.taken`            | start  | Rules 10 and 70                              | Take one away, or use `replace` for that of an edge or a plugin            |
| `route.unknown`          | start  | Rule 65                                      | Write the address that the message suggests                                |
| `route.nobody_can_call`  | start  | Rule 20                                      | Add `from: "anyone"`, or a collection                                      |
| `route.not_opened`       | start  | Rule 21, a warning                           | Add the address to `mayOpen`, if it is meant to be open                    |
| `route.not_a_change`     | 500    | Rule 34. The caller gets `system.unexpected` | Add `writes` and `action`                                                  |
| `route.nobody`           | 500    | Rule 37. The caller gets `system.unexpected` | Add `runsAs`                                                               |
| `route.answer_invalid`   | 500    | Rule 52. The caller gets `system.unexpected` | Give a value that JSON has                                                 |
| `auth.signature_invalid` | 401    | Rule 23                                      | For the sender: check the secret and the clock. Without `WWW-Authenticate` |
| `action.only_by_route`   | 409    | Rule 50                                      | Send a request to its address                                              |

The own codes of rule 60 have the status that stands there, and 409 without one.

## Security and tenancy

- **Closed by default.** Without a line that says otherwise, nobody without a sign-in reaches a route, and nobody without a grant reaches one that changes something. An open route without `runsAs` has no records at all.
- **What a route can still get wrong.** With `runsAs`, code can hand out what its role may read. With another source than `data`, nothing is checked. Both are the same in an action today.
- **A reading route is open to each member** (rule 17). Its records follow their rights, but a value that it takes from elsewhere does not. `who.has` is for that, and the design of `around` brings one line for many routes.
- **Another workspace:** the workspace is fixed before the code runs, and no call can name another. In a webhook, the signature is checked before the body may name one.
- **Another website:** an open route never looks at a sign-in (rule 18), and all others keep rules 18 to 21 of RFC 36.
- **Sent twice:** `Idempotency-Key` or `once`. Two at the same moment: the second waits, and gets the answer of the first or `request.in_progress` (RFC 23 rule 39), so the sender tries again. A webhook that somebody recorded is refused after 5 minutes, except with `github`, which signs no time: there, the key of `once` protects for 7 days.
- **A crash halfway:** with `writes`, nothing is saved, and neither is the key. The sender repeats, and it works.
- **A flood** of an open route is not stopped yet. Limits come with `around`, before the first release.
- **What an answer tells a stranger:** whether an address exists, as for edges today. Nothing of a workspace, a record or a reason.

## What we did not choose, and why

| Option                                                | Why not                                                                                                                            |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Classes with decorators                               | They need modules and wiring, and the types of an address cannot come from a decorator                                             |
| The path of a file as the address                     | One place less. But methods, `extend` and conflicts then live in names of files, and a file with five small routes is not possible |
| A prefix that is added without a word, such as `/api` | `GET /invoices/:id` reads nicer. But nobody finds by searching what they see in the browser, and `extend` would have two spellings |
| A change without a name                               | One line less. But a role and the history would then go by the address, and moving a route would take away rights                  |
| A transaction around every route                      | Reading needs none, and a call to another server would hold locks                                                                  |
| `writes` found out by watching the code               | It would be known only after it ran                                                                                                |
| Zod as our own type for input                         | Everybody knows it. But it does not know our amounts, relations and rights, and its versions would be ours                         |
| `refuse` without `throw`                              | Works, and reads well. After it, the compiler still takes a value for possibly missing                                             |
| A sign-in that an open route may look at              | "Hello Ana" on an open page. It opens the way for other websites to act for her. A page can ask a second route                     |

## How to test it

- The five routes of the example, in the folder of the example product, with Ana, with Eve of another workspace, and with nobody.
- Rule 11 with every pair of a fixed part, `:name` and `*name`, in both orders of files.
- For each value of rule 51: absent, `null`, empty, another type, a list, `__proto__`, twice, too long.
- A webhook with a wrong signature, an old one, the second of two secrets, twice at once, twice with a changed body, and with a crash before the end.
- Types: a file that has to compile, and lines that must not.
- The smallest route fits on one line: `route("GET /hello", { from: "anyone", handle: () => "Hello" })`. A test holds it.

## Slices

1. Addresses, matching, `route` for reading, our types, `from: "anyone"`, answers. With it, the first example of RFC 58 runs.
2. `data.invoice` in place of `data("invoice")`, the short form of `where`, and the one object of rule 57, in actions and hooks too.
3. `writes`: routes as actions, and one more address for an action.
4. `refuse` with codes and status, everywhere.
5. Foreign schemas, forms, bytes, streams, `maxBytes`, `maxSeconds`.
6. `signed`, `workspace`, `once`, `runsAs`.
7. `extend`, `replace`, `remove`, and routes of plugins with `mayOpen`.
8. `fetch` in tests, `sign`, and the search between workspaces.

2 and 4 need nothing of the others. 3, 5 and 7 need 1. 6 needs 3. 8 grows with each.

## Changes to other RFCs

- **RFC 9:** `mayOpen` in `app.config.json`, `routes` in the manifest.
- **RFC 14:** rule 42 here says what a route may leave out. All else holds for `defineAction`.
- **RFC 20:** the folder `routes/`, also in rule 53 there. The step `code` loads it, and `actions` checks it.
- **RFC 23:** `keep_until`; rule 41 here for step 2; `refuse` with a code and a status.
- **RFC 24 and 46:** `data` by property.
- **RFC 27:** the short form of `where` in code.
- **RFC 36:** routes stand before edges in step 4. The table of rule 35 gets the codes above.
- **RFC 37:** methods in the patterns of `describe`; rule 48 here.
