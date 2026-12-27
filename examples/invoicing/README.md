# Invoicing: an example product

A small service that somebody sells to many companies. Each company has customers, projects, the times that people worked on them, and invoices. It is written only with what the framework gives to the author of an app, so you can copy all of it.

## What does not work yet

- **You cannot install the framework.** Its packages are not published, so this runs only inside a clone of this repository. The names `@unpublished/…` and `fw-dev` will change.
- **This example runs with one company.** An app can serve many, and the [guide for many companies](../../docs/guides/many-companies.md#what-changes-in-an-app-that-you-have) says what you change here for that. In the tests there are several already, and no address shows one of them anything of another.
- **Work can be billed twice.** An invoice is always for all the times of a project, also for those that an earlier one had. A time that names its invoice comes next.
- **The letters go nowhere.** `services/mailing.ts` names a company that does not exist. Put the one that sends your mail in its place.

## What is in which file

| File                                   | What it is                                                                                                                                                    | In NestJS                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `schema/*.json`                        | The kinds of records. Tables, checked input and ready-made addresses such as `POST /api/v1/customers` come from them                                          | Tables of the ORM, DTOs, a module and a controller for each                                 |
| `access/roles.ts`                      | Who may do what                                                                                                                                               | Guards, and a condition in each query                                                       |
| `routes/project-summary.ts`            | An address with a function behind it                                                                                                                          | A controller and a provider                                                                 |
| `routes/invoices.ts`                   | Routes that change something. Each is saved as a whole or not at all, and the history says who did it. The last one adds to an address that was there already | A controller and a provider, a transaction, an audit table, an interceptor                  |
| `routes/paid.ts`                       | What Stripe calls after a payment                                                                                                                             | A controller with the raw body, a check of the signature, a table of the messages that came |
| `routes/exports.ts`                    | A file, and one rule for everything below `/exports/`                                                                                                         | A controller with `StreamableFile`, a guard and a throttler                                 |
| `services/pricing.ts`                  | Code that several routes use                                                                                                                                  | A provider                                                                                  |
| `services/payment-pages.ts`            | A client that is made once for the whole app, with its secret                                                                                                 | A provider with `useFactory` and the config module                                          |
| `routes/project-page.ts`, `pages/`     | A page that shows what somebody else changes, without being loaded again                                                                                      | `@Sse()`, an event emitter, Redis between the servers, and a check of the rights            |
| `routes/history.ts`                    | Who did what to an invoice, with names. The framework writes it with each change                                                                              | An audit table, and code in each service that fills it                                      |
| `services/letters.ts`                  | What two jobs have in common: a letter to the customer of an invoice                                                                                          | A provider                                                                                  |
| `services/mailing.ts`                  | A program of somebody else that the app calls                                                                                                                 | A provider with `HttpService`                                                               |
| `jobs/receipt.ts`                      | A letter after each payment. The event and the job are saved together                                                                                         | An event emitter, an outbox so that nothing is lost, and a processor of BullMQ, with Redis  |
| `jobs/remind.ts`                       | Work at a fixed time, in each company. The invoice remembers its reminder, so there is one                                                                    | `@Cron`, a lock so that one server does it, a processor, and a query with the company in it |
| `jobs/bill-later.ts`                   | Work that happens later and changes records: saved once, with the end of the job                                                                              | A processor of BullMQ, a transaction, and a table that says what was done already           |
| `migrations/`                          | How the tables change. A command writes them                                                                                                                  | Migrations of the ORM                                                                       |
| `tests/*.test.ts`                      | Tests on a real database. A member of a test calls an address, with `ana.get("/…")`                                                                           | The testing module, with Supertest                                                          |
| `app.config.json`, `plugins.lock.json` | The plugins of the app, and exactly which ones were found                                                                                                     | The imports of `AppModule`                                                                  |
| `compose.yaml`, `database-accounts.sh` | A database for development. Those with `mariadb` in their name do the same with MariaDB                                                                       | The same                                                                                    |

Words that you meet in these files:

- A **workspace** is one company with its own records. No query names it: `data` holds only the records of the company that asks.
- An **action** is the one way to change something, such as `invoice.create`. Each collection has some already.
- A **grant** is one right in a role, written with `allow`. It names an action, or `read` of a collection.
- A **state** is a status that changes only in the steps of its `transitions`. An invoice goes from `draft` to `open` to `paid`, and never back.
- **`writes`** says what a route changes. With it, nobody may call the route until a role allows its `action`.
- **`writes` in a job** says the same. What it changes and its own end are saved together, so it happens once. A call to another server is not part of that and can happen again, so a job with `writes` makes none: write two jobs.
- **`on`** says which job follows an event, such as `invoice.paid`. The step `pay` in `schema/invoice.json` gives the event its name.
- **`every`** is a job at fixed times, such as each day at 8 in UTC. It runs once for each company, with any number of servers.
- **`runsAs`** names a role whose rights the code has while it runs, in place of the caller's. No person can send an invoice past the route, because only the role `billing` may take that step.
- **`once`** gives the ID of a message. A second one with the same ID changes nothing.
- **`personal`** stands at each field in `schema/`. It says whether the field holds data about a person, such as a name or an address.

## Start it

You need git, Node.js 26.15.1 or a later 26.x, curl 7.82 or later, openssl, and Docker. The commands are for the shell of Linux and macOS.

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
cd examples/invoicing
```

What the app must know of your computer stands in `.env`. Git ignores this file, so you make your own:

```sh
umask 077
cat > .env <<END
APP__CORE__ENVIRONMENT=development
APP__CORE__SIGN_UP=true
APP__CORE__APP_KEY=env:APP_KEY
APP__CORE__DATABASE_ENGINE=postgres
APP__CORE__DATABASE_HOST=127.0.0.1
APP__CORE__DATABASE_PORT=25432
APP__CORE__DATABASE_NAME=invoicing_dev
APP__CORE__DATABASE_USER=app
APP__CORE__DATABASE_PASSWORD=env:DATABASE_APP_PASSWORD
APP__CORE__DATABASE_MIGRATION_USER=migrations
APP__CORE__DATABASE_MIGRATION_PASSWORD=env:DATABASE_MIGRATION_PASSWORD
APP__CORE__DATABASE_TLS=false
APP_KEY=$(openssl rand -hex 32)
DATABASE_APP_PASSWORD=$(openssl rand -hex 32)
DATABASE_MIGRATION_PASSWORD=$(openssl rand -hex 32)
DATABASE_ADMIN_PASSWORD=$(openssl rand -hex 32)
STRIPE_SECRET=$(openssl rand -hex 32)
PAYMENT_KEY=$(openssl rand -hex 32)
END
```

`STRIPE_SECRET` and `PAYMENT_KEY` are made up here. With a real account, they are the ones that Stripe and the other company show you.

Start the database, make the tables, and start the app:

```sh
docker compose up --detach --wait
npx fw-dev migrate expand
npx fw-dev start
```

**With MariaDB,** write `mariadb` behind `APP__CORE__DATABASE_ENGINE=`, and `docker compose --file compose.mariadb.yaml` in place of `docker compose`.

The app shows a link. Leave it running, and sign up in a second terminal in the same folder, with your link:

```sh
umask 077
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
APP=http://localhost:3000
curl --silent --output /dev/null --cookie-jar .env.ana "$LINK"
curl --silent --cookie .env.ana "$APP/.auth/sign-up" --json '{ "address": "ana@example.com" }'
```

No mail is sent in development. The code stands where the app runs:

```sh
CODE=your-code-has-other-letters-than-this-one
curl --silent --cookie .env.ana --cookie-jar .env.ana "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password-here\" }"
npx fw-dev member add --address=ana@example.com --roles=accountant
```

Ana is an accountant now. She adds a customer and a project, and asks for its summary:

```sh
new() { curl --silent --cookie .env.ana "$APP/api/v1/$1" --header "Origin: $APP" --json "$2" | node -p 'JSON.parse(fs.readFileSync(0)).id'; }
CUSTOMER=$(new customers '{ "name": "Port Authority", "email": "port@example.com" }')
PROJECT=$(new projects "{ \"name\": \"Harbor\", \"customer\": \"$CUSTOMER\" }")
curl --silent --cookie .env.ana "$APP/projects/$PROJECT/summary"
```

```json
{ "name": "Harbor", "minutes": "0", "unpaid": 0, "total": [] }
```

## See a page that updates itself

The page of the project is at `/projects/<ID>/page`. Open the link of the app in a browser, and sign in: the app has no page for that, so paste this into the console of the browser.

```js
await fetch("/.auth/sign-in", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ address: "ana@example.com", password: "choose-your-own-password-here" }),
});
```

Then open the page in two windows, and add an invoice in the terminal as below. It stands in both after about a second.

## See what it does by itself

Ana writes an invoice that was due long ago, and sends it:

```sh
INVOICE=$(new invoices "{ \"project\": \"$PROJECT\", \"total\": { \"amount\": \"120.00\", \"currency\": \"EUR\" }, \"due\": \"2026-02-01\" }")
curl --silent --cookie .env.ana --header "Origin: $APP" --request POST "$APP/invoices/$INVOICE/send"
```

Tomorrow at 8 in UTC, the customer would get a reminder. This shows when that is, and how the last run went:

```sh
npx fw-dev jobs --schedules
```

Now somebody pays. Stripe would tell the app, and signs what it says. Here you do both:

```sh
SECRET=$(sed -n 's/^STRIPE_SECRET=//p' .env)
BODY="{ \"id\": \"evt_1\", \"type\": \"invoice.paid\", \"data\": { \"object\": { \"metadata\": { \"invoice\": \"$INVOICE\" } } } }"
TIME=$(date +%s)
SIGNATURE=$(printf '%s' "$TIME.$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/.* //')
curl --silent --cookie .env.ana --header "Stripe-Signature: t=$TIME,v1=$SIGNATURE" --json "$BODY" "$APP/webhooks/stripe"
```

The history says who did what, with the name of a member who has given one. Nobody of the company has paid, so there it is the system:

```sh
curl --silent --cookie .env.ana "$APP/invoices/$INVOICE/history"
```

The receipt cannot go out, because the company that sends our mail does not exist. The app says so where it runs, and tries it again, with longer and longer pauses. After ten tries the job has failed for good, and stands in this list:

```sh
npx fw-dev jobs
```

Once the cause is repaired, `npx fw-dev jobs retry` and the ID start it again, or `npx fw-dev jobs retry --name=invoice.sendReceipt` all of them.

## Change it

**You change a file in `schema/`,** for example with one field more. Stop the app, and bring the database to the same state before you start again:

```sh
npx fw-dev migrate plan
npx fw-dev migrate finish --name=my-change
npx fw-dev migrate expand
npx fw-dev start
```

`plan` writes what has to change into `migrations/next.json`, so you can read it first. `finish` gives this file its name, and `expand` changes the database.

**You change code.** Stop the app and start it again. `npx fw-dev check` finds many mistakes without a start.

**You run the tests.** They make databases of their own, and leave yours alone. This starts PostgreSQL and MariaDB with Podman, and removes both at the end. Type it in the folder of the clone, two above this one:

```sh
node scripts/check/databases/run.ts "examples/invoicing/tests/*.test.ts"
```

An app outside this clone names a server of its own. [The test kit](../../packages/public/testing/README.md) says how.

## Clean up

Stop the app with Ctrl+C. This removes the database with everything in it:

```sh
docker compose down --volumes
rm .env .env.ana
```
