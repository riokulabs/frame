# Routes

A route is an address with a function of yours behind it. It says what may come in and who may call it, and what the function returns is the answer.

```ts title="routes/hello.ts"
import { route } from "@unpublished/sdk";

export const hello = route("GET /hello/:name", {
  from: "anyone",
  handle: ({ params }) => ({ message: `Hello ${params.name}!` }),
});
```

Export it from a file in `routes/`. There is nothing to register.

On this page: [address](#address) · [input](#input) · [answers](#answers) · [who may call it](#who-may-call-it) · [reading data](#reading-data) · [live updates](#live-updates) · [changing data](#changing-data) · [saying no](#saying-no) · [limits](#limits) · [all options](#options) · [what `handle` gets](#what-handle-gets) · [errors](#errors) · [coming from NestJS](#coming-from-nestjs)

The examples use the invoices of [Getting started](../getting-started.md).

## Address

The method and the address stand in one text: `"GET /invoices/:invoice"`.

- **Methods:** `GET`, `QUERY`, `POST`, `PUT`, `PATCH` and `DELETE`. A `GET` route answers `HEAD` too.
- **`:invoice`** stands for any one part. Its name begins with a small letter.
- **The order of your files does not matter.** A fixed word wins over a placeholder: `/invoices/unpaid` goes to `GET /invoices/unpaid`, and not to `GET /invoices/:invoice`.
- **Two routes with the same address** stop the start, with both files named.
- **Not possible:** a slash at the end, more than 16 parts, wildcards, and addresses that begin with `/w/` or a dot. Those belong to the framework.

## Input

Say what you expect, and your function gets nothing else. The types in your editor come from the same lines.

```ts title="routes/list.ts"
import { choice, integer, route } from "@unpublished/sdk";

export const list = route("GET /invoices", {
  query: {
    status: choice({ options: ["open", "paid"], default: "open" }),
    limit: integer({ min: 1, max: 100, default: 20 }),
  },
  async handle({ query: { status, limit }, data }) {
    const { records, more } = await data.invoice.page({ where: { status }, sort: ["due"], limit });
    return { invoices: records, more };
  },
});
```

| Part     | What it is               | Without it                       |
| -------- | ------------------------ | -------------------------------- |
| `params` | The parts of the address | Each part is a `string`          |
| `query`  | What stands behind `?`   | Any value there is refused       |
| `body`   | The body, as JSON        | A request with a body is refused |

A wrong value never reaches your code. `GET /invoices?limit=0&page=2` gets a 422 that names each mistake:

```json
{
  "title": "What stands behind the ? of this address is wrong.",
  "status": 422,
  "code": "input.invalid",
  "faults": [
    { "field": "limit", "expected": "a whole number from 1 to 100" },
    { "field": "page", "expected": "no field with this name" }
  ]
}
```

**The types of fields:**

| Function                         | Value in your code                                         | Options                         |
| -------------------------------- | ---------------------------------------------------------- | ------------------------------- |
| `string()`                       | `string`, short                                            | `max`: 1 to 512, 512 without it |
| `text()`                         | `string`, long                                             |                                 |
| `integer()`                      | `number`                                                   | `min`, `max`                    |
| `float()`                        | `number`                                                   |                                 |
| `bigint()`                       | `string`, a whole number                                   |                                 |
| `decimal({ precision, scale })`  | `string`, exact                                            | `precision`, `scale`: needed    |
| `boolean()`, `flag()`            | `boolean`                                                  | `flag()` is `false` if absent   |
| `choice({ options })`            | One of the texts                                           | `options`: needed               |
| `date()`, `time()`, `datetime()` | `string`: `2026-02-01`, `08:00:00`, `2026-02-01T08:00:00Z` |                                 |
| `id("invoice")`                  | `string`, the ID of a record                               |                                 |
| `money()`                        | `{ amount, currency }`                                     | Only in `body`                  |
| `zonedDatetime()`                | `{ local, zone }`                                          | Only in `body`                  |
| `period()`                       | `{ start, end }`                                           | Only in `body`                  |

Each takes `required: true`, and most take a `default`. Without either, the value can be `undefined`.

**You use Zod, Valibot or ArkType?** Give `params`, `query` or `body` a schema of any library that follows [Standard Schema](https://standardschema.dev). It does not work together with `writes`.

**The raw request is not there:** no headers, no cookies, and no body that is not JSON. For a message that another program signs, `from: signed(…)` checks the header for you.

## Answers

| You return                          | Status | It is sent as                                                        |
| ----------------------------------- | ------ | -------------------------------------------------------------------- |
| A text                              | 200    | `text/plain`                                                         |
| An object, a list, a number, `null` | 200    | JSON                                                                 |
| Nothing                             | 204    |                                                                      |
| `` html`<p>${name}</p>` ``          | 200    | `text/html`. Each value is escaped                                   |
| `redirect("/invoices")`             | 303    | A redirect inside the app. `{ status: 301 }` and `{ outside: true }` |
| `reply(value, { status, headers })` | Yours  | The value as above, with your status and headers                     |
| A `Response`                        | Yours  | As it is, also in pieces. Not with `writes`                          |

A page:

```ts title="routes/page.ts"
import { html, id, Money, route } from "@unpublished/sdk";

export const page = route("GET /invoices/:invoice/page", {
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { customer, total } = await data.invoice.get(params.invoice);
    return html`<h1>${customer}</h1><p>${Money.from(total).format("en")}</p>`;
  },
});
```

Scripts do not run in it, because the app sends a `Content-Security-Policy` that forbids them. To allow yours, send that header yourself with `reply`.

A file:

```ts title="routes/export.ts"
import { reply, route } from "@unpublished/sdk";

export const file = route("GET /invoices.csv", {
  async handle({ data }) {
    const lines = ["customer,due,status"];
    for await (const { customer, due, status } of data.invoice.each({ sort: ["due"] })) {
      lines.push(`"${customer.replaceAll('"', '""')}",${due},${status}`);
    }
    return reply(lines.join("\n"), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="invoices.csv"',
      },
    });
  },
});
```

The answer of another server:

```ts title="routes/rates.ts"
import { route } from "@unpublished/sdk";

export const rates = route("GET /rates", {
  handle: () => fetch("https://rates.example.com/today"),
});
```

Of an answer that `fetch` gave, the status, the body and the headers about the body are sent. Its cookies are not.

## Who may call it

| You write                 | Who gets in                                                             |
| ------------------------- | ----------------------------------------------------------------------- |
| Nothing                   | Every member who is signed in                                           |
| `roles: ["accountant"]`   | Members with one of these roles                                         |
| `writes` and `action`     | Members with a role that allows the action, see [below](#changing-data) |
| `from: "anyone"`          | Everybody, 60 times a minute for each sender                            |
| `from: signed(stripe, …)` | A program that signs its messages with a secret                         |

A route with `POST`, `PUT`, `PATCH` or `DELETE` has to say one of the last four. Otherwise the app does not start.

An open page can greet whoever is signed in:

```ts title="routes/welcome.ts"
import { route } from "@unpublished/sdk";

export const welcome = route("GET /welcome", {
  from: "anyone",
  who: "optional",
  handle: ({ who }) => `Welcome, ${who?.name ?? "stranger"}!`,
});
```

One rule for many routes, such as everything below `/admin/`, is written once with [`around`](../routes/around.md). [Open and signed routes](../routes/open-and-signed.md) has the last two in full.

## Reading data

`data` has each collection by its name. It gives what the caller may see. A record that is hidden from them is like one that does not exist.

```ts title="routes/one.ts"
import { id, route } from "@unpublished/sdk";

export const one = route("GET /invoices/:invoice", {
  params: { invoice: id("invoice") },
  handle: ({ params, data }) => data.invoice.get(params.invoice),
});
```

| Method                            | Gives                                           | If there is none      |
| --------------------------------- | ----------------------------------------------- | --------------------- |
| `get(id)`                         | The record                                      | 404 `data.not_found`  |
| `findOne({ customer: "Harbor" })` | The first that fits                             | `undefined`           |
| `find({ where, sort })`           | A list of all that fit                          | An empty list         |
| `page({ where, sort, limit })`    | `{ records, more, next }`: the first `limit`    | `records` is empty    |
| `each({ where, sort })`           | All of them, for `for await`                    | No round              |
| `exists(where)`, `count(where)`   | A yes or no, or the exact number                | `false`, `0`          |
| `sum("total", where)`             | The exact sum. For money, one for each currency | `0`, or an empty list |
| `history(id)`                     | Who changed it, when and what: the newest 100   | 404 `data.not_found`  |

**The list of `find` is complete.** If it has over 10,000 records, or over 16,000,000 bytes in fields of the type `text`, your code gets the error `data.query_too_large` and no part of it, and the caller a 500. Then go through them with `each`, or let the database add up with `sum`. The limit for texts also holds for a page. The texts of the first record do not count, so each record can be read by itself.

**All long texts together take at most half of the memory of a server,** and those of one company half of that. If there is no room, a question with more than 100,000 bytes of texts gets `system.busy`, which the caller may send again. A loop with `each` waits up to 10 seconds for room, but not in an action.

**`page` needs a `limit`, up to 200.** `more` says whether there are others, and `next` as `after` gives them.

**A sum of numbers is a text** with every digit, such as `"42"`. To calculate with it, write `Number(await data.booking.sum("people"))`.

**`runsAs: "reporter"`** reads with the rights of a role in place of the caller's. A route with `from: "anyone"` needs it to read anything at all, since nobody is signed in.

## Live updates

A page can hear at once that a record has changed. Return `changes` as the whole answer:

```ts title="routes/live.ts"
import { route } from "@unpublished/sdk";

export const live = route("GET /invoices/live", {
  handle: ({ data }) => data.invoice.changes({ where: { status: "open" } }),
});
```

In the browser, listen with `EventSource`:

```js
const updates = new EventSource("/invoices/live");
updates.addEventListener("ready", () => readAll());
updates.addEventListener("change", ({ data }) => readOne(JSON.parse(data).id));
updates.addEventListener("gone", ({ data }) => removeOne(JSON.parse(data).id));
```

- **`ready`** comes at the beginning, and whenever something may have been missed. Read everything that the page shows.
- **`change`** has the `id` and the `version` of a record, and never a value. Read the record as always.
- **`gone`** has the `id` of a record that the page can no longer read with this question: it was deleted, does not fit `where` any more, or is hidden now. It does not say which, and comes up to a minute later. If it is back by then, nothing comes.
- **Everybody hears only of what they may read.** Whoever signs out or loses the right hears nothing more.
- **It takes about a second,** also if another server saved the change.

With more than 1,000 records, `gone` never comes. Then `ready` has `{ "gone": false }` as its `data`, so narrow the question with `where`, or read the list again from time to time.

It works only in a `GET` route for members.

**If the answer is not 200, the browser gives up.** That is so while the app starts anew, and for whoever is signed out. So listen for `error`, and try again yourself:

```js
updates.addEventListener("error", () => {
  if (updates.readyState === EventSource.CLOSED) {
    setTimeout(listenAgain, 5000); // Or ask to sign in, if nobody is.
  }
});
```

**One stream for a page, and HTTP/2 in front of the app.** Without HTTP/2, a browser has six connections to one address, for all its tabs together. With six streams open, it asks the app for nothing more, not even for a page. A [proxy](../online/proxy.md) with HTTP/2 has no such limit.

**What comes later:** another record can decide who may see this one, such as the team of a project. If that changes, or somebody gets a new role, the page has it after the next `ready`, 15 minutes later at most.

A whole page with its script is in the [example](../examples/invoicing.md#a-page-that-updates-itself).

## Changing data

Say what the route changes with `writes`, and give the change a name with `action`:

```ts title="routes/settle.ts"
import { id, refuse, route } from "@unpublished/sdk";

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  action: "invoice.settle",
  writes: ["invoice"],
  async handle({ params, data }) {
    const { status } = await data.invoice.get(params.invoice, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(params.invoice, { status: "paid" });
  },
});
```

Then allow the action in a role. Until then nobody may call the route, and `dev` says so:

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.settle"), allow("invoice.add")],
});
```

**Do not allow `invoice.update` as well.** The right to the action covers every change that `writes` names. `invoice.update` and `invoice.create` are rights of their own: they open the ready-made addresses `PATCH /api/v1/invoices/<id>` and `POST /api/v1/invoices`, where the code of your route does not run. An accountant with `invoice.update` could change an invoice that is paid already, around the check above.

With `writes`:

- **All of it is saved, or nothing.** The function runs in one transaction. An error, `refuse` or a status from 400 on undoes everything.
- **`data` can change records too:** `create`, `update` and `delete`, in the collections that `writes` names. What the route reads, the caller needs the right to read.
- **`lock: true`** keeps others from changing the record until you are done.
- **The history** says who did it, under the name of the action.
- **A client can safely try again.** With the header `Idempotency-Key`, the second request gets the answer of the first, and nothing happens twice.
- **It can run up to three times** when two changes meet. So call no other server here. Start a [job](./jobs.md) with `later`: it runs once the change is saved.

Creating something, with a status and a header:

```ts title="routes/add.ts"
import { date, money, reply, route, string } from "@unpublished/sdk";

export const add = route("POST /invoices", {
  body: {
    customer: string({ required: true, max: 120 }),
    email: string({ required: true, max: 254 }),
    total: money({ required: true }),
    due: date({ required: true }),
  },
  action: "invoice.add",
  writes: ["invoice"],
  async handle({ body, data }) {
    const { id } = await data.invoice.create(body);
    return reply({ id }, { status: 201, headers: { location: `/invoices/${id}` } });
  },
});
```

## Saying no

`refuse("…")` ends the route with 409 and your sentence, of 200 characters at most. Whoever calls reads it, so put nothing secret in it.

```json
{ "title": "This invoice is paid already.", "status": 409, "code": "action.refused" }
```

For another status, return `reply({ … }, { status: 403 })`. Anything that you throw yourself becomes a 500, and its text is never sent.

## Limits

[`limit: "10 per hour"`](../routes/limits.md) takes `minute`, `hour` or `day`. It counts for each member, each token, and each sender who is not signed in. Over it, the answer is 429 with `Retry-After`. Each server counts by itself.

| What                           | Limit                                                               |
| ------------------------------ | ------------------------------------------------------------------- |
| Calls of an open route         | 60 per minute for each sender, or your `limit`                      |
| Body                           | 1 MiB. The setting `APP__CORE__BODY_LIMIT` changes it, up to 16 MiB |
| Time for an answer             | 30 seconds                                                          |
| Time for a route with `writes` | 5 seconds                                                           |

## Options

Only `handle` is needed.

| Option       | Type                            | Default                         | What it does                                                            |
| ------------ | ------------------------------- | ------------------------------- | ----------------------------------------------------------------------- |
| `handle`     | function                        | needed                          | Your code. What it returns is the answer                                |
| `params`     | fields or schema                | each part is a text             | What the parts of the address have to be                                |
| `query`      | fields or schema                | nothing is taken                | What may stand behind `?`                                               |
| `otherQuery` | `"ignore"`                      | others are refused              | Lets other values behind `?` pass. Your code does not see them          |
| `body`       | fields or schema                | no body is taken                | What the JSON has to be. Not with `GET`                                 |
| `from`       | `"anyone"` or `signed(…)`       | members                         | Opens the route to people without a sign-in, or to a program that signs |
| `roles`      | list of roles                   | every member                    | Only members with one of them                                           |
| `who`        | `"optional"`                    | off                             | Tells an open `GET` route who is signed in                              |
| `limit`      | `"60 per minute"`               | none, open routes 60 per minute | How often. An open route with `writes` needs it                         |
| `runsAs`     | name of a role                  | the caller                      | Whose rights `data` has                                                 |
| `load`       | list                            | none                            | Fetches what many routes need, before `handle`                          |
| `writes`     | list of collections or fields   | only reads                      | What it changes. Not with `GET` or `QUERY`                              |
| `action`     | text such as `"invoice.settle"` | needed with `writes`            | The name for roles and the history                                      |
| `calls`      | list of actions                 | none                            | The actions that it runs with `run`                                     |
| `emits`      | list of events                  | none                            | The events that it emits with `emit`                                    |
| `rounds`     | rules by name                   | none                            | How `round` and `divide` round amounts                                  |
| `once`       | function or `false`             | needed: `signed` with `writes`  | The ID of a signed message, so that a second one changes nothing        |
| `ignore`     | function                        | none                            | Signed messages that nobody needs. They get 204                         |
| `workspace`  | function                        | that of the address             | The company that a signed message is for                                |

## What `handle` gets

| Name                      | What it is                                                                                                     | When                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `params`, `query`, `body` | The input, checked                                                                                             | Always                                |
| `data`                    | The records                                                                                                    | Not in an open route without `runsAs` |
| `can`                     | Whether they have a right: [`await can("invoice.read", "email")`](../people/roles.md#ask-what-they-may-do)     | Not with `runsAs`                     |
| `use`                     | Gives a service: `use(pricing).totalFor(id)`                                                                   | Always                                |
| `log`                     | Writes to the [log](../online/logs.md#your-own-lines), with the number of the request                          | Always                                |
| `measure`                 | [Runs a function, and says how long it took](../online/logs.md#measure-a-part-yourself) if the request is slow | Always                                |
| `linkTo`                  | The whole address of a path: `linkTo("/invoices/7")`                                                           | Always                                |
| `who`                     | `{ id, name }` of the member, or `undefined`                                                                   | With `who`                            |
| `round`, `divide`         | Exact amounts, by a rule in `rounds`                                                                           | With `rounds`                         |
| `later`                   | Starts a job once the change is saved                                                                          | With `writes`                         |
| `run`                     | Runs an action, inside the same transaction                                                                    | With `writes`                         |
| `emit`                    | Says that something has happened                                                                               | With `writes`                         |
| `newId`                   | A new ID                                                                                                       | With `writes`                         |
| `now`                     | When the request began, as an ISO text                                                                         | With `writes`                         |

## Errors

Each error is JSON of the type `application/problem+json`, with `title`, `status`, `code` and `request`, and with `fix` if there is something to do. That of `refuse` has no `fix`. The number in `request` stands in the log too.

| Status | `code`                    | When                                                                                                        |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 400    | `request.invalid`         | The body is no JSON                                                                                         |
| 401    | `auth.required`           | Nobody is signed in                                                                                         |
| 403    | `access.denied`           | No role of the caller allows it                                                                             |
| 403    | `auth.cross_site`         | A browser sent it from another website, or without `Origin`                                                 |
| 404    | `data.not_found`          | There is no such record, or the caller may not see it                                                       |
| 404    | `request.unknown_address` | No route has this address                                                                                   |
| 405    | `request.wrong_method`    | The address has other methods. `Allow` names them                                                           |
| 409    | `action.refused`          | Your code called `refuse`                                                                                   |
| 412    | `data.version_conflict`   | Somebody else changed the record first                                                                      |
| 413    | `request.too_large`       | The body is over the limit                                                                                  |
| 422    | `input.invalid`           | A value is wrong. `faults` names each one                                                                   |
| 422    | `request.key_reused`      | The same `Idempotency-Key` came with something else                                                         |
| 429    | `limit.exceeded`          | Too many calls                                                                                              |
| 500    | `action.failed`           | Your code threw an error in a route with `writes`. Nothing was saved, and the log has the file and the line |
| 500    | `system.unexpected`       | Your code threw an error in any other route. The log has the file and the line                              |

**At the start,** `route.invalid` and `route.taken` name each mistake in a route with its file, and the app does not run until they are gone. `route.open` and `route.for_all_members` are only warnings: look whether you meant it. `npx fw-dev routes` lists every route and who may call it.

## Coming from NestJS

| NestJS                                   | Here                                                   |
| ---------------------------------------- | ------------------------------------------------------ |
| `@Controller("invoices")`, `@Get(":id")` | `route("GET /invoices/:id", …)`                        |
| `@Param()`, `@Query()`, `@Body()`        | `params`, `query`, `body`                              |
| `ValidationPipe`, `ParseUUIDPipe`        | The types of the fields                                |
| `@UseGuards()`, `@Roles()`               | `roles`, or `writes` with an action that a role allows |
| `@HttpCode()`, `@Header()`               | `reply(value, { status, headers })`                    |
| `@Redirect()`                            | `redirect("/address")`                                 |
| `throw new ConflictException("…")`       | `refuse("…")`                                          |
| Interceptors and middleware              | `around`                                               |
| `ThrottlerModule`                        | `limit`                                                |
| `@Req()`, `@Res()`                       | Not there. Return a `Response` for full control        |

## Related

- [Jobs](./jobs.md): work that goes on after the answer
- Reference: [`fw-dev routes`](../reference/cli/routes.md) · [Settings](../reference/settings.md) · [Log events](../reference/log-events.md)
