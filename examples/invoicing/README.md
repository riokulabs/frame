# Invoicing: an example product

A small service that somebody sells to many companies. Each company has customers, projects, the times that people worked on them, and invoices. It is written only with what the framework gives to the author of an app, so you can copy all of it.

## What does not work yet

- **You cannot install the framework.** Its packages are not published, so this runs only inside a clone of this repository. The names `@unpublished/…` and `fw-dev` will change.
- **This example runs with one company.** An app can serve many, and the [guide for many companies](../../docs/guides/many-companies.md#what-changes-in-an-app-that-you-have) says what you change here for that. In the tests there are several already, and no address shows one of them anything of another.
- **Nobody can send an invoice yet.** Only the tests do it. A route for that, with a role of its own, comes next.

## What is in which file

| File                                   | What it is                                                                                                           | In NestJS                                                   |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `schema/*.json`                        | The kinds of records. Tables, checked input and ready-made addresses such as `POST /api/v1/customers` come from them | Tables of the ORM, DTOs, a module and a controller for each |
| `access/roles.ts`                      | Who may do what                                                                                                      | Guards, and a condition in each query                       |
| `routes/project-summary.ts`            | An address with a function behind it                                                                                 | A controller and a provider                                 |
| `migrations/`                          | How the tables change. A command writes them                                                                         | Migrations of the ORM                                       |
| `tests/*.test.ts`                      | Tests on a real database. A member of a test calls an address, with `ana.get("/…")`                                  | The testing module, with Supertest                          |
| `app.config.json`, `plugins.lock.json` | The plugins of the app, and exactly which ones were found                                                            | The imports of `AppModule`                                  |
| `compose.yaml`, `database-accounts.sh` | A database for development. Those with `mariadb` in their name do the same with MariaDB                              | The same                                                    |

Four words that you meet in these files:

- A **workspace** is one company with its own records. No query names it: `data` holds only the records of the company that asks.
- An **action** is the one way to change something, such as `invoice.create`. Each collection has some already.
- A **grant** is one right in a role, written with `allow`. It names an action, or `read` of a collection.
- A **state** is a status that changes only in the steps of its `transitions`. An invoice goes from `draft` to `open` to `paid`, and never back.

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
END
```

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

## Clean up

Stop the app with Ctrl+C. This removes the database with everything in it:

```sh
docker compose down --volumes
rm .env .env.ana
```
