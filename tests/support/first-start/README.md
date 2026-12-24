<!-- A test runs the commands on this page, so review a change here like code. -->

# Start the help desk on a database of your own

You give the help desk an empty database, let the framework make its tables, and start it. Then you add a field, and the tables follow.

A test follows this page from top to bottom on PostgreSQL and on MariaDB, so it stays true.

## What does not work yet

- **There is nothing to use in it yet.** The help desk starts, checks its database and listens. It has no page and saves no ticket. To try that, there is
  [a help desk that keeps its records in memory](../help-desk/README.md).
- **There is no command line.** Four small files take its place: `plan.ts`, `finish.ts`, `expand.ts` and `run.ts`.

## Before you begin

You need git, Node.js 26.15.1 or a later 26.x, and Docker or Podman for the database. With Podman, write `podman` in place of `docker`. The commands are for the
shell of Linux and macOS.

Get the framework, build it, and copy the help desk into a folder of its own inside the clone:

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
cp -R tests/fixtures/guide-data help-desk
cp tests/support/first-start/*.ts help-desk
cd help-desk
```

The build prints nothing when it worked. Stay in this folder and in this terminal for all that follows.

## 1. Start an empty database

Choose one of the two. The password is only for trying: the database can be reached from this computer alone.

**PostgreSQL:**

```sh
docker run --detach --name help-desk-db --publish 127.0.0.1:55432:5432 \
  --env POSTGRES_USER=help_desk --env POSTGRES_PASSWORD=only-for-trying --env POSTGRES_DB=help_desk docker.io/library/postgres:18
export APP__CORE__ENVIRONMENT=development
export APP__CORE__DATABASE_ENGINE=postgres
export APP__CORE__DATABASE_HOST=127.0.0.1
export APP__CORE__DATABASE_PORT=55432
export APP__CORE__DATABASE_NAME=help_desk
export APP__CORE__DATABASE_USER=help_desk
export APP__CORE__DATABASE_PASSWORD=env:DB_PASSWORD
export APP__CORE__DATABASE_TLS=false
export DB_PASSWORD=only-for-trying
```

**MariaDB:**

```sh
docker run --detach --name help-desk-db --publish 127.0.0.1:55432:3306 \
  --env MARIADB_USER=help_desk --env MARIADB_PASSWORD=only-for-trying --env MARIADB_DATABASE=help_desk \
  --env MARIADB_RANDOM_ROOT_PASSWORD=1 docker.io/library/mariadb:11.8
export APP__CORE__ENVIRONMENT=development
export APP__CORE__DATABASE_ENGINE=mariadb
export APP__CORE__DATABASE_HOST=127.0.0.1
export APP__CORE__DATABASE_PORT=55432
export APP__CORE__DATABASE_NAME=help_desk
export APP__CORE__DATABASE_USER=help_desk
export APP__CORE__DATABASE_PASSWORD=env:DB_PASSWORD
export APP__CORE__DATABASE_TLS=false
export DB_PASSWORD=only-for-trying
```

The database needs some seconds before it answers. The lines with `export` tell the app where it is, and that this is your own computer:
without the word `development`, the app wants a key and an address, as on a server. `env:DB_PASSWORD` says that the password stands in the variable
`DB_PASSWORD`, so it is in no file.

## 2. Plan the tables

First lock the app, as [the first guide](../../../docs/guides/first-app.md) explains:

```sh
node lock.ts
```

```text
The app is locked.
```

A **migration** is a file that says how the tables change. The first one makes them all. Plan it:

```sh
node plan.ts
```

```text
Planned in migrations/next.json. Changes: 2
```

These are the two collections, `customer` and `ticket`. In an app of your own, you read this file now. If it is right, finish it and give it a name:

```sh
node finish.ts first
```

```text
Finished: migrations/20261223204441-first.json
```

The number is the time in UTC, so yours is another one. It is the same number wherever this page shows the file again. You commit this file with your code, and
nobody changes it any more.

## 3. See what happens too early

The database is still empty. Start the app all the same:

```sh
node run.ts
```

```text
error migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/20261223204441-first.json
  Fix: Expand the database with the files of this release.
```

The app did not start, and wrote nothing. If it says `database.unavailable`, the database is not ready: wait a moment and try again.

## 4. Make the tables, and start

To **expand** a database is to add what the new release needs:

```sh
node expand.ts
```

```text
The database is ready.
```

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running
```

The link is another one after each start. There is nothing to see behind it yet. If port 3000 is taken on your computer, choose another one with
`export APP__CORE__PORT=3001`.

The app runs until you press Ctrl+C. Do that now: it closes the database and ends, and prints nothing more. Then start it a second time. It needs no other step:

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running
```

Stop it again with Ctrl+C.

## 5. Add a field

Customers get a phone number. It is the last field here:

`schema/customer.json`:

```json
{
  "format": 1,
  "id": "col_customer",
  "name": "customer",
  "plural": "customers",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_cu_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": true },
    { "id": "fld_cu_email", "name": "email", "type": "string", "max": 200, "required": true, "personal": true },
    { "id": "fld_cu_phone", "name": "phone", "type": "string", "max": 40, "personal": true }
  ]
}
```

```sh
node run.ts
```

```text
error migration.missing
  The schema of the app differs from its last finished migration.
  Where: migrations
  Fix: Plan a migration and finish it.
```

So nobody forgets the migration. Plan and finish it:

```sh
node plan.ts
```

```text
Planned in migrations/next.json. Changes: 1
```

```sh
node finish.ts phone
```

```text
Finished: migrations/20261223204452-phone.json
```

The database does not have the new field yet, and the app says so:

```sh
node run.ts
```

```text
error migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/20261223204452-phone.json
  Fix: Expand the database with the files of this release.
```

Expand it as before. This adds the column and keeps every record. In those that were there, the phone number is empty:

```sh
node expand.ts
```

```text
The database is ready.
```

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running
```

Stop it with Ctrl+C.

## Clean up

This removes the database with everything in it, and the folder:

```sh
docker rm --force --volumes help-desk-db
cd ..
rm -r help-desk
```

The variables are gone when you close the terminal.
