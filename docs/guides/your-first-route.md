<!-- A test runs the commands on this page, so review a change here like code. -->

# Your first own route

> **There are newer pages about this:** [Getting started](../../site/getting-started.md) and [Routes](../../site/core/routes.md).

A **route** is an address with a function of yours behind it. You write one that says hello, in an empty folder and without a database. Then you write one that a real product needs: what is still unpaid in a project. It shows each person only what they may see, and you write no code for that.

A test follows this page from top to bottom on PostgreSQL and on MariaDB, so it stays true.

## What does not work yet

- **You cannot install the framework.** Its packages are not published, so this works only inside a clone of this repository. The names `@unpublished/…` and `fw-dev` will change.
- **This page only reads records.** A route can change them too: see [Changing data](../../site/core/routes.md#changing-data).
- **There is no license.** You may read the code, but not use it ([README](../../README.md)).

## Before you begin

You need git, Node.js 26.15.1 or a later 26.x, and curl 7.82 or later. The second half also needs Docker. The commands are for the shell of Linux and macOS.

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
mkdir hello
cd hello
```

## 1. Say hello

An app is a folder. This one needs four small files.

`package.json`:

```json
{
  "name": "hello",
  "private": true,
  "type": "module"
}
```

`app.config.json`:

```json
{
  "app": "hello",
  "plugins": []
}
```

`.env` says that this is the computer of a developer. Keep it out of Git.

`.env`:

```ini
APP__CORE__ENVIRONMENT=development
```

And the route:

`routes/hello.ts`:

```ts
import { route } from "@unpublished/sdk";

export const hello = route("GET /hello/:name", {
  from: "anyone",
  handle: ({ params }) => `Hello ${params.name}!`,
});
```

- The method and the address stand in one text. `:name` is a part that can be anything, and your editor knows `params.name` from it.
- `from: "anyone"` opens the route to people without an account. Without this line, only members of the app get in. Each sender can call it 60 times a minute. `limit: "10 per hour"` beside it says something else, and works on any route.
- What `handle` returns is the answer: a text as it is, anything else as JSON.

You name the file nowhere else. The app finds each route that a file in `routes/` exports.

## 2. Start it

The first command writes down what the app consists of. You need it again only when you add or change a plugin.

```sh
npx fw-dev resolve
```

```text
The app is locked. Commit plugins.lock.json.
```

```sh
npx fw-dev start
```

```text
warning route.open
  Anybody can call these routes, also without a sign-in: GET /hello/:name.
  Where: routes/hello.ts
  Fix: take out from: "anyone" where only members should get in.
hello, without a version, framework 0.0.0, in development
Signing up is off: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
hello is running at http://localhost:3000, after 0.4 seconds
```

The warning is there so that nobody opens a route by mistake. Here you want it.

Open the link in your browser, and then `http://localhost:3000/hello/Tom`. Or stay in the terminal: leave the app running, and open a second one in the same folder. `LINK` is the link that your app shows:

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
APP=http://localhost:3000
umask 077
curl --silent --output /dev/null --cookie-jar .env.cookies "$LINK"
curl --silent --cookie .env.cookies "$APP/hello/Tom"
```

```text
Hello Tom!
```

The file `.env.cookies` remembers that you opened the link. Without it, an app in development only says `ready`.

The first terminal now has a line for each request, such as `09:12:41  GET  /hello/:name  nobody  200  3 ms  1b2c7e90…`: when it was over, what was asked for, who asked, the status, how long it took, and its number. The answer of a request that failed has the same number as `request`, so you find its line.

While you write, `npx fw-dev dev` saves you the stopping and starting. It starts the app again after each saved file, and until the new one is ready, the old one answers. If a file has a mistake, it shows which, and the old app goes on. Your browser stays inside. This page uses `start`, so that you see each step.

You wrote nothing for a wrong address or a wrong method, and both have an answer:

```sh
curl --silent --cookie .env.cookies --request POST "$APP/hello/Tom"
```

```json
{
  "title": "This address does not take this method.",
  "status": 405,
  "code": "request.wrong_method",
  "fix": "Use a method that the header `Allow` names.",
  "request": "4dcfd2e19f9a71d1361fcaeb7f81a8fb",
  "retry": false
}
```

Stop the app with Ctrl+C.

## 3. Make an app with a database

The second route belongs to a product that sends invoices. `create` makes an app with a database, a sign-in and a small example, which you take out:

```sh
cd ..
npx fw-dev create invoices --engine=postgres
cd invoices
rm schema/ticket.json actions/report.ts tests/report.test.ts migrations/*.json
SETTINGS="$(grep -v SIGN_UP_ROLE .env)" && printf '%s\n' "$SETTINGS" > .env
```

The last line takes a setting out of `.env`: the role that whoever signs up gets. It names the role of the example, which this app will not have, so the app would not start. Here you give each person a role yourself.

`create` prints the commands that come next. This page has them too, in the order in which you need them here. With `--engine=mariadb`, all of it works the same.

Two files say what the app keeps. A project has a name:

`schema/project.json`:

```json
{
  "format": 1,
  "id": "col_project",
  "name": "project",
  "plural": "projects",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_project_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": false }
  ]
}
```

An invoice belongs to a project:

`schema/invoice.json`:

```json
{
  "format": 1,
  "id": "col_invoice",
  "name": "invoice",
  "plural": "invoices",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_invoice_project",
      "name": "project",
      "type": "relation",
      "target": "project",
      "required": true,
      "onDelete": "restrict",
      "personal": false
    },
    { "id": "fld_invoice_total", "name": "total", "type": "money", "required": true, "personal": false },
    {
      "id": "fld_invoice_status",
      "name": "status",
      "type": "enum",
      "options": ["draft", "open", "paid"],
      "default": "draft",
      "personal": false
    }
  ]
}
```

[Describe your data](./describe-your-data.md) explains each key. And who may do what: an accountant sees everything, a worker only the projects.

`access/roles.ts`:

```ts
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("project.read"), allow("project.create"), allow("invoice.read"), allow("invoice.create")],
});

export const worker = defineRole("worker", {
  grants: [allow("project.read")],
});
```

## 4. Write the summary

`routes/project-summary.ts`:

```ts
import { id, route } from "@unpublished/sdk";

export const summary = route("GET /projects/:project/summary", {
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const open = { project: project.id, status: "open" };
    const unpaid = await data.invoice.count(open);
    const sum = await data.invoice.sum("total", open, { currency: "EUR" });
    return { name: project.name, unpaid, sum };
  },
});
```

- **`params`** says what a part of the address has to be, here the ID of a project. Anything else is refused before your code runs. `query` does the same for what stands behind the `?`, and `body` for the body.
- **`data`** has your collections by their names. It gives what the caller may see, and nothing else. A project that is hidden from them is as one that does not exist.
- **There is no `from`,** so only members get in.
- **`count`** gives the exact number of invoices that the caller may see.
- **`sum`** adds up a field over the same invoices, exact to the last digit. The total is a `money`, so you name a currency and get one amount. Without a currency, you get a list with one amount for each.
- **If the total is hidden from the caller on any invoice that they may see, there is no sum,** also if that invoice belongs to another project. They get 403 `access.field_not_readable`, and not a number that is too small.

## 5. Start it with a database

A **migration** is a file that says how the tables change. The first one makes them all:

```sh
npx fw-dev resolve
```

```text
The app is locked. Commit plugins.lock.json.
```

```sh
npx fw-dev migrate plan
```

```text
Planned in migrations/next.json:
  add invoice (app): instant
  add project (app): instant
```

```sh
npx fw-dev migrate finish --name=first
```

```text
Finished: migrations/20261225033053-first.json. Commit it.
```

Start the database, and make the tables in it:

```sh
docker compose up --detach --wait
```

```sh
npx fw-dev migrate expand
```

```text
Brought to the database:
  migrations/20261225033053-first.json
```

```sh
npx fw-dev start
```

```text
warning route.for_all_members
  Every member can call these routes: GET /projects/:project/summary.
  Where: routes/project-summary.ts
  Fix: name roles where only some members should get in. Which records they see is limited by their rights in any case.
invoices 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, invoices@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
invoices is running at http://localhost:3000, after 0.9 seconds
```

**Somebody else clones your app?** Git leaves out `.env` and `.env.tests.json`, because they hold passwords. After `npm install`, `npx fw-dev env create --engine=postgres` writes both for their computer, with passwords of its own, and names each setting that still needs a value. Then the same commands as here start the app, with a new, empty database.

## 6. Ask as Ana

Ana does the invoices. In the second terminal, go to the folder `invoices` and sign her up. The link is another one now:

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
APP=http://localhost:3000
umask 077
curl --silent --output /dev/null --cookie-jar .env.ana "$LINK"
curl --silent --cookie .env.ana "$APP/.auth/sign-up" --json '{ "address": "ana@example.com" }'
```

```json
{ "data": { "sent": true } }
```

No mail is sent in development. The code stands where the app runs:

```text
Mail to ana@example.com: Sign up for invoices
  Your code: your-code-has-other-letters-than-this-one-x
  It counts once, for 7 days.
```

```sh
CODE=your-code-has-other-letters-than-this-one-x
curl --silent --cookie .env.ana --cookie-jar .env.ana "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password-here\" }"
```

```json
{ "data": { "user": "01a2ab40-72ac-7b12-b059-687f0bcd0ef0" } }
```

She has an account. You make her a member, with a role:

```sh
npx fw-dev member add --address=ana@example.com --roles=accountant
```

```text
member:01a2ab40-78b1-7dd5-a156-69cb99d957eb
```

Now she needs a project with invoices. For creating and reading records, the app has [addresses already](./call-your-app-over-rest.md):

```sh
curl --silent --cookie .env.ana "$APP/api/v1/projects" --header "Origin: $APP" --json '{ "name": "Harbor" }'
```

```json
{ "id": "01a2ab40-7938-7efc-9699-718abd2901b1", "version": 1 }
```

`PROJECT` is the ID that you got:

```sh
PROJECT=01a2ab40-7938-7efc-9699-718abd2901b1
invoice() {
  curl --silent --output /dev/null --cookie .env.ana "$APP/api/v1/invoices" --header "Origin: $APP" --json "{ \"project\": \"$PROJECT\", \"total\": { \"amount\": \"$1\", \"currency\": \"EUR\" }, \"status\": \"$2\" }"
}
invoice 120.00 open
invoice 80.50 open
invoice 10.00 paid
curl --silent --cookie .env.ana "$APP/projects/$PROJECT/summary"
```

```json
{ "name": "Harbor", "unpaid": 2, "sum": { "amount": "200.5000", "currency": "EUR" } }
```

That is your route. Two invoices are open, and the paid one does not count.

## 7. Ask as somebody else

Ben works on projects. He signs up in the same way, with cookies of his own:

```sh
curl --silent --output /dev/null --cookie-jar .env.ben "$LINK"
curl --silent --cookie .env.ben "$APP/.auth/sign-up" --json '{ "address": "ben@example.com" }'
```

```json
{ "data": { "sent": true } }
```

```text
Mail to ben@example.com: Sign up for invoices
  Your code: your-code-has-other-letters-than-this-one-x
  It counts once, for 7 days.
```

```sh
CODE=your-code-has-other-letters-than-this-one-x
curl --silent --output /dev/null --cookie .env.ben --cookie-jar .env.ben "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password-here\" }"
curl --silent --cookie .env.ben "$APP/projects/$PROJECT/summary"
```

```json
{
  "title": "There is no such workspace, or you do not belong to it.",
  "status": 404,
  "code": "workspace.not_found",
  "fix": "Check the name of the workspace, and whether you belong to it.",
  "request": "689035d1d0a9c39081bb93c60d1dd064",
  "retry": false
}
```

An account alone opens nothing. As a worker he gets in, and may read projects, but no invoices:

```sh
npx fw-dev member add --address=ben@example.com --roles=worker
```

```text
member:01a2ab40-78b1-7dd5-a156-69cb99d957eb
```

```sh
curl --silent --cookie .env.ben "$APP/projects/$PROJECT/summary"
```

```json
{
  "title": "There is no such collection, or you may not read it.",
  "status": 403,
  "code": "access.denied",
  "fix": "Ask whoever manages the roles for the right to do this.",
  "request": "41bbb767222456728640af5e0e10bdad",
  "retry": false
}
```

He does not get the number 0, which would be wrong and look right. Your route has no line about that: `data` knows who asks.

And an address with something else in place of an ID never reaches your code:

```sh
curl --silent --cookie .env.ana "$APP/projects/harbor/summary"
```

```json
{
  "title": "A part of this address is wrong.",
  "status": 422,
  "code": "input.invalid",
  "fix": "Correct what `faults` or the message names, and send it again.",
  "request": "0e2d8cb94483ff10f9e60e45e90b52ee",
  "retry": false,
  "faults": [
    {
      "field": "project",
      "expected": "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between"
    }
  ]
}
```

**A route can show more than its caller may see.** Say that Ben should know how many invoices are open, and still not read them. Give the route a role of its own, with `runsAs: "reporter"`, and allow `invoice.read` in that role. Then `data` has what the role may see, and not what Ben may see. Who may call the route is another question: `roles` says it, as before. The project in the address still has to be there for Ben. So nobody can ask for one that is hidden from them. A route with `from: "anyone"` reads no records at all without such a role.

**With `runsAs`, let the caller choose no filter that narrows below what they may know.** Somebody who asks for the sum of all invoices due up to the 3rd, and then up to the 4th, subtracts the two and knows the invoice of the 4th. `count` tells as much in the same way.

## 8. Make something once for all routes

A client for another program, such as one for search, is made once for the whole app. Write it into a file in `services/`:

`services/search.ts`:

```ts
import { singleton } from "@unpublished/sdk";

/** In your app, this class comes from the package of the other program. */
class SearchClient {
  readonly #url: string;
  constructor(url: string) {
    this.#url = url;
  }
  addressOf(words: string) {
    return `${this.#url}/search?q=${encodeURIComponent(words)}`;
  }
  close() {}
}

export const search = singleton("search", {
  secrets: { url: "env:SEARCH_URL" },
  create: ({ url }) => new SearchClient(url.reveal()),
  close: (client) => client.close(),
});
```

- **A route, an action or a hook gets it with `use`,** as in `handle: ({ use }) => use(search).addressOf("harbor")`. It is made at the first use, and everybody gets the same one. So keep nothing in it that belongs to one caller.
- **`secrets`** says where each secret is, here in the variable `SEARCH_URL`. `.env` works too. If it is missing, the app does not start and names it. In a text or in the log it shows as `[secret]`, and only `reveal()` gives it.
- **If the client has to connect first,** make `create` an `async` function, and write `await use(search)`.
- **`close`** runs when the app stops, after the last request.
- **In a test,** `fake(search, { addressOf: () => "https://example.com" })` takes its place. Then nobody asks for the secret.

## 9. Take a message that another program has signed

Your payment service tells you when somebody has paid. It has no account, and it signs each message with a secret that only the two of you know.

`routes/paid.ts`:

```ts
import { route, signed, stripe, unchecked } from "@unpublished/sdk";

interface PaymentEvent {
  id: string;
  type: string;
  data: { object: { metadata: { invoice: string } } };
}

export const paid = route("POST /webhooks/stripe", {
  from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
  body: unchecked<PaymentEvent>(),
  ignore: ({ body }) => body.type !== "invoice.paid",
  once: ({ body }) => body.id,
  runsAs: "payments",
  action: "invoice.receivePayment",
  writes: ["invoice"],
  async handle({ body, data }) {
    const { invoice } = body.data.object.metadata;
    await data.invoice.get(invoice, { lock: true });
    await data.invoice.update(invoice, { status: "paid" });
  },
});
```

- **None of your code runs before the signature is right,** and the message is not older than 5 minutes. Everybody else hears 401, and the log says what was wrong. Only the body is signed, and not the address. So take nothing that matters from `params` or `query`.
- **`once`** gives the ID of the message. Such services send a message again if they get no answer. The second one changes nothing and gets the same status with an empty body, also if both come at the same moment. Of your answer, only the status is kept, because it could hold personal data. The ID belongs to the `action`: you can move the route to another address, but with another name for the action, old messages count again. If `handle` fails, nothing is saved, and the next try counts.
- **`ignore`** answers 204 to what you do not need, and asks no database.
- **`runsAs`** is needed here, because nobody is signed in. Define the role `payments` and allow `invoice.read`, `invoice.update` and `invoice.receivePayment` in it. Without the last one, or without the secret, the app does not start.
- **For other senders,** take `standardWebhooks`, or describe the signature: `signature({ header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" })` is the one of GitHub, which signs no time. So the app never forgets the ID of such a message.

## 10. Change an address that is there already

The plugin for REST answers at `/api/v1` for each of your collections and actions. If one address does not fit your app, change that one alone:

`routes/changes.ts`:

```ts
import { extend, remove, replace } from "@unpublished/sdk";

export const withPage = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer }) => ({ ...answer, page: `/invoices/${params.id}` }),
});
export const newest = replace("GET /api/v1/invoices", {
  handle: ({ data }) => data.invoice.find({ limit: 10 }),
});
export const noDelete = remove("DELETE /api/v1/invoices/:id");
```

- **`extend` adds to an answer.** `after` runs if the request succeeds, and gets what this person would have got, so nothing that they may not read. What it returns is sent in its place. It works for addresses that read. For one that changes something, use `replace`.
- **`after` hides nothing.** A field that it takes out here still stands in the list and in what `.query` finds. To hide a field, take the right to it out of the roles.
- **`replace` puts a route of your own there.** Who may call it is what you write there, and nothing of the old one counts any more.
- **`remove` closes an address.** Whoever asks gets `request.wrong_method`, or `request.unknown_address` if no other method is left.

`npx fw-dev routes` shows what is left. An address that does not exist stops the start, with the nearest name.

**Closing an address takes no right away.** The action can still run in other ways, such as inside another action, and `npx fw-dev check` names those. If nobody should run it, take the right to it out of the roles.

## 11. Load what many routes need

Several of your routes begin with the same line: they fetch the project or the invoice in the address. Write it once, and list it where it is needed:

`routes/invoice-pages.ts`:

```ts
import { id, load, refuse, route } from "@unpublished/sdk";

const invoice = load("invoice", {
  params: ["invoice"],
  get: ({ params, data }) => data.invoice.get(params.invoice),
});

export const state = route("GET /invoices/:invoice/state", {
  params: { invoice: id("invoice") },
  load: [invoice],
  handle: ({ invoice }) => ({ status: invoice.status }),
});

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  load: [invoice],
  writes: ["invoice"],
  action: "invoice.settle",
  async handle({ invoice, data }) {
    // Somebody else can have settled it since it was loaded.
    const { status } = await data.invoice.get(invoice.id, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(invoice.id, { status: "paid" });
    return { id: invoice.id };
  },
});
```

- **What `get` returns stands in `handle` under the name,** and your editor knows its type. A route whose address has no `:invoice` does not compile.
- **It runs right before `handle`,** once all that was sent is right. If it finds nothing or refuses, that is the answer, and `handle` does not run.
- **To go on without the record, ask with `findOne`.** It gives `undefined` if there is none. A `try` around `get` does not help in a route with `writes`: an error of `data` ends the whole change there, also when you catch it. In a route that only reads, you can catch one: `if (error instanceof DataError && error.code === "data.query_too_large")`. You import `DataError` from the SDK, and your editor knows the codes.
- **It has the rights of the route:** those of the caller, or of the role in `runsAs`. So one route can find a record that another one does not.
- **It only reads, and it locks nothing.** Before you decide something by the record, such as whether it still has to be paid, read it again with `lock: true`, as above. If you only save it, give `{ version: invoice.version }` in place of that: then a change in between is refused with `data.version_conflict`.

## 12. Go through a long list

`find` without a `limit` gives every record, up to 10,000 in one answer with all that they bring along, and with 16 MB of long texts at most. Those of its first record do not count, so each record can be read by itself. A list with a `limit` has the same limit for its texts. If there are more, it fails with `data.query_too_large`, so a sum of your own is never too small without a word. For a list without an end there is `each`, and for a screen there is `limit`, with the next page later:

`routes/lists.ts`:

```ts
import { reply, route, text } from "@unpublished/sdk";

export const report = route("GET /reports/invoices.csv", {
  async handle({ data }) {
    const lines = ["invoice,status"];
    for await (const { id, status } of data.invoice.each({ sort: ["createdAt"] })) {
      lines.push(`${id},${status}`);
    }
    return reply(lines.join("\n"), { headers: { "content-type": "text/csv; charset=utf-8" } });
  },
});

export const pages = route("GET /invoice-pages", {
  query: { after: text() },
  async handle({ query: { after }, data }) {
    const { records, next } = await data.invoice.find({
      sort: ["createdAt"],
      limit: 50,
      ...(after !== undefined && { after }),
    });
    return { records, next };
  },
});
```

- **How new an answer is:** what your caller saved before is there at once, and what others saved after 5 seconds at the latest. With `strong: true` in the question, that is there at once too. Today, with one database server, every answer is that new.
- **`each` gives every record that fits,** one after another, however many there are. It asks for 200 at a time, so the whole list is never in memory. `break` ends it, and nothing more is asked.
- **`where` says which records you mean,** in both: `data.invoice.each({ where: { status: "open" } })`. A plain value means "is equal". For all else there are functions, which you import from the SDK: `lt`, `lte`, `gt`, `gte`, `both`, `oneOf`, `empty`, `notEmpty` and more. For a field with a day, `today()` is today and `today("-7 days")` a week ago, as in `{ due: lte(today("-7 days")) }`. For one with a time, there are `now()`, `now("-2 hours")` and `startOf("month")`. `count`, `sum`, `findOne` and `exists` take the same condition, without the word `where`.
- **`not` turns a value or a comparison around:** `{ status: not("paid") }`, or `{ due: not(empty()) }`. An empty field is not paid either, so its record is found too.
- **A name with a dot goes through a relation:** `{ "project.name": "Harbor" }` finds the invoices of this project. Two relations are the most. If an invoice has no project, `not("Harbor")` and `empty()` fit it. If it has one that your caller may not see, nothing fits: otherwise they would learn something about it.
- **`some` and `none` ask about the records that point here.** You write the name of their collection, a dot, and their field: `data.project.find({ where: { "invoice.project": some({ status: "open" }) } })` gives the projects with an open invoice. With `none({ status: "open" })`, you get the others, and `none()` gives those without any invoice.
- **The editor knows the fields of each record** that comes back, as with `get`. With `select: ["status"]`, it offers only this field, `id` and `version`.
- **For "or", there is the long form:** `{ or: [{ field: "status", op: "eq", value: "open" }, { field: "due", op: "isEmpty" }] }`. Then all of the condition is written in it: the two forms cannot be mixed. Never take a whole `where` from a request. A value that a caller sent is safe in the short form, because it is never more than a value there.
- **What others change meanwhile** counts as it is when its turn comes. Without `sort`, or with one whose values do not change, no record comes twice.
- **A route that deletes the record in its own address cannot answer twice.** Whoever sends the same request again with the same repeat key hears `request.replay_unavailable`. Nothing is deleted a second time.
- **In a route with `writes`, a loop can change 500 records at most.** With more, the answer is `data.too_many_records`, and nothing is saved.
- **A loop that adds to its own list does not end by itself.** Give it an end, such as a condition that `createdAt` is before `now`.
- **Check what you hand on from the caller.** A wrong question is a mistake in your code, also if the wrong part came from outside: a field that does not exist, or a `limit` above 200. The caller gets 500 and a number, because they cannot correct your question. The log has the same number, the field and the line. So write `query: { limit: integer({ min: 1, max: 200 }) }` before you pass `limit` on. Then the caller hears what is wrong before your code runs.
- **`next` stands in a page as long as there is `more`.** Whoever asked sends it back as `after`, with the same question. It is encrypted, and good for nobody else: anything else gets `data.page_mark_invalid`. It can be longer than a `string` may be, so `after` is a `text`.

## Clean up

Stop the app with Ctrl+C. This removes the database with everything in it, and both folders:

```sh
docker compose down --volumes
cd ..
rm -r hello invoices
```

## Where to read on

| What                             | Where                                                                 |
| -------------------------------- | --------------------------------------------------------------------- |
| All types of fields              | [Describe your data](./describe-your-data.md)                         |
| Roles that see only some records | [Say who may do what](./who-may-do-what.md)                           |
| Changing records                 | [Write and run an action](./write-an-action.md)                       |
| A whole small product            | [An example for sending invoices](../../examples/invoicing/README.md) |
| What routes will be able to do   | [S-109](../specs/S-109-write-my-own-routes-and-services.md)           |
| The product that this grows into | [S-108](../specs/S-108-send-invoices-for-many-companies.md)           |
