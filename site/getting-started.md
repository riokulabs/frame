# Getting started

In ten minutes you have an app that keeps invoices in a database, answers at an address of your own, and has a test.

## Before you begin

You need git, [Node.js](https://nodejs.org) 26.15.1 or a later 26.x, and Docker. The commands are for the shell of Linux and macOS.

## Install

There is no release on npm yet, so the framework comes from its repository, and your app stands in a folder inside it:

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
```

## Create an app

```sh
npx fw-dev create my-app --engine=postgres
cd my-app
```

`--engine=mariadb` works the same. You get:

| File                      | What it is                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `app.config.json`         | The plugins of the app. Two are there: one answers over REST, and one signs people in |
| `schema/ticket.json`      | A kind of record. Each file in `schema/` becomes a table                              |
| `access/roles.ts`         | Who may do what                                                                       |
| `actions/report.ts`       | A change to the data that has a name                                                  |
| `tests/report.test.ts`    | Its test                                                                              |
| `migrations/`             | How the tables change. A command writes these files                                   |
| `.env`, `.env.tests.json` | Settings and passwords for this computer. Git ignores both                            |
| `compose.yaml`            | The database for development                                                          |

`create` also prints the commands that come next. Follow this page instead: here you need no `npm install`, because the packages come from the clone, and `dev` in place of `start`.

The tickets are a small example. They do not get in your way on this page. For an app of your own, [take them out](#without-the-example) now, before the first `migrate expand`.

## Start it

```sh
npx fw-dev resolve
docker compose up --detach --wait
npx fw-dev migrate expand
npx fw-dev dev
```

`resolve` writes down which plugins the app uses, and `migrate expand` makes the tables. Then the app runs:

```text
my-app 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, my_app@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-has-other-letters
my-app is running at http://localhost:3000, after 1.1 seconds
```

**Open the link once.** It lets your browser in. Leave the app running: it shows a line for each request, and `dev` starts it again whenever you save a file. Use a second terminal, in the folder `my-app`, for everything else.

## Your first route

```ts title="routes/hello.ts"
import { route } from "@unpublished/sdk";

export const hello = route("GET /hello/:name", {
  from: "anyone",
  handle: ({ params }) => ({ message: `Hello ${params.name}!` }),
});
```

Open <http://localhost:3000/hello/Ana>:

```json
{ "message": "Hello Ana!" }
```

You register the file nowhere. `from: "anyone"` lets people in who are not signed in. Without it, only members of the app get in.

## Add your data

```json title="schema/invoice.json"
{
  "format": 1,
  "id": "col_invoice",
  "name": "invoice",
  "plural": "invoices",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_invoice_customer",
      "name": "customer",
      "type": "string",
      "max": 120,
      "required": true,
      "personal": true
    },
    { "id": "fld_invoice_email", "name": "email", "type": "string", "max": 254, "required": true, "personal": true },
    { "id": "fld_invoice_total", "name": "total", "type": "money", "required": true, "personal": false },
    { "id": "fld_invoice_due", "name": "due", "type": "date", "required": true, "personal": false },
    {
      "id": "fld_invoice_status",
      "name": "status",
      "type": "enum",
      "options": ["open", "paid"],
      "default": "open",
      "personal": false
    }
  ]
}
```

- **`id`** never changes, so you can rename a field later and keep its data.
- **`"scope": "workspace"`** gives each company its own invoices. A workspace is one company that uses your app.
- **`personal`** says whether the field holds data about a person.

The tables have to follow. `plan` writes a migration that you can read, `finish` gives it a name, and `expand` runs it:

```sh
npx fw-dev migrate plan
npx fw-dev migrate finish --name=invoices
npx fw-dev migrate expand
```

You now have REST for invoices, at `/api/v1/invoices`. Nobody may use it until a role says so.

## Say who may use it

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.update")],
});
```

One role is built in: `core.owner` gives and takes the roles of others. It opens no record, so whoever has only this one sees no invoice. For the boss of a company, make a role of your own beside it. It may be called `owner`.

## A route that reads data

```ts title="routes/unpaid.ts"
import { route } from "@unpublished/sdk";

export const unpaid = route("GET /invoices/unpaid", {
  async handle({ data }) {
    const open = { status: "open" };
    return {
      count: await data.invoice.count(open),
      total: await data.invoice.sum("total", open, { currency: "EUR" }),
    };
  },
});
```

`data` has your collections by their names, with types from the schema. It finds only what the caller may see, so there is no check of a role or a company here.

## Test it

```ts title="tests/unpaid.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("only open invoices count", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["accountant"] });
  const invoice = { customer: "Harbor", email: "harbor@example.com", due: "2026-02-01" };
  await ana.post("/api/v1/invoices", { body: { ...invoice, total: { amount: "120.00", currency: "EUR" } } });
  await ana.post("/api/v1/invoices", { body: { ...invoice, total: { amount: "80.50", currency: "EUR" } } });
  await ana.post("/api/v1/invoices", {
    body: { ...invoice, total: { amount: "10.00", currency: "EUR" }, status: "paid" },
  });

  const answer = await ana.get("/invoices/unpaid");
  assert.deepEqual(await answer.json(), { count: 2, total: { amount: "200.5000", currency: "EUR" } });
});

test("a stranger gets nothing", async () => {
  const company = await app.workspace();
  const answer = await company.stranger.get("/invoices/unpaid");
  assert.equal(answer.status, 401);
});
```

```sh
npm test
```

```text
✔ only open invoices count
✔ a stranger gets nothing
```

The test runs on the real database, in one of its own that is removed at the end. Each `workspace()` is a new company, so no test sees the records of another.

## Sign in and call it

The app has a sign-in, but no pages yet, so this uses curl. Take the link that `dev` shows:

```sh
LINK=http://localhost:3000/.try/your-link-has-other-letters
APP=http://localhost:3000
curl --silent --output /dev/null --cookie-jar .env.cookies "$LINK"
curl --silent --cookie .env.cookies "$APP/.auth/sign-up" --json '{ "address": "ana@example.com" }'
```

In development no mail is sent. The code stands where the app runs. Choose a password with it, and give yourself the role:

```sh
CODE=the-code-that-the-app-shows
curl --silent --cookie .env.cookies --cookie-jar .env.cookies "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password\" }"
npx fw-dev member add --address=ana@example.com --roles=accountant
```

Now add an invoice, and ask your route:

```sh
curl --silent --cookie .env.cookies --header "Origin: $APP" "$APP/api/v1/invoices" --json '{ "customer": "Harbor", "email": "harbor@example.com", "total": { "amount": "120.00", "currency": "EUR" }, "due": "2026-02-01" }'
curl --silent --cookie .env.cookies "$APP/invoices/unpaid"
```

```json
{ "count": 1, "total": { "amount": "120.0000", "currency": "EUR" } }
```

## Without the example

Right after `create`, in the folder of the app:

```sh
rm schema/ticket.json access/roles.ts actions/report.ts tests/report.test.ts migrations/*.json
SETTINGS="$(grep -v SIGN_UP_ROLE .env)" && printf '%s\n' "$SETTINGS" > .env
```

The last line takes a setting out of `.env`: the role that whoever signs up gets. It names the role of the example, and without that role the app does not start. Then go on with [Start it](#start-it).

**You ran `migrate expand` already?** Then the tickets stand in your database, and in the history of its tables. As long as only this computer has the database, throw it away with everything in it, and take out the example as above:

```sh
docker compose down --volumes
```

## If something goes wrong

| You see                         | What to do                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------- |
| `ready` in place of the answer  | Open the link that `dev` shows, in the same browser                               |
| `error migration.missing`       | The schema has changed. Run the three `migrate` commands                          |
| `waiting migration.not_applied` | Run `npx fw-dev migrate expand`. The app goes on by itself                        |
| `401 auth.required`             | Sign in, or send the cookies: `--cookie .env.cookies`                             |
| `403 auth.cross_site`           | A request that changes something needs the header `Origin`, as a browser sends it |
| `403 access.denied`             | Your member has no role that allows it: `npx fw-dev member add …`                 |

Every message of the framework names what is wrong, where, and what to do.

## Next

- [Routes](./core/routes.md): input, answers, rights and errors
- [Jobs](./core/jobs.md): send a mail after an invoice is paid
