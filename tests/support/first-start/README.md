<!-- A test runs the commands on this page, so review a change here like code. -->

# Start the help desk on a database of your own

You give the help desk an empty database, let the framework make its tables, and start it. Then you sign up, become a member, and open a ticket that is still there after
a restart. At the end you add a field, and the tables follow.

A test follows this page from top to bottom on PostgreSQL and on MariaDB, so it stays true.

## What does not work yet

- **It is for your own computer alone.** Outside of development nobody can sign in yet.
- **There are no pages.** You talk to it with `curl`. Whoever opens its link in a browser only sees that it runs.
- **There is no command that makes somebody a member.** The file `add-member.ts` does it. For the other small files there is [a command](#the-same-from-the-command-line).
- **A new field cannot get a value in the records that are there.** A migration with such a fill value is refused before anything changes ([issue 1158](https://github.com/riokulabs/frame/issues/1158)).

## Before you begin

You need git, Node.js 26.15.1 or a later 26.x, curl 7.82 or later (`curl --version` says which), and Docker or Podman for the
database. The commands are for the shell of Linux and macOS.

Get the framework, build it, and copy the help desk into a folder of its own inside the clone:

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
cp -R tests/fixtures/guide-data help-desk
cp -R tests/support/first-start/. help-desk
cd help-desk
```

The build prints nothing when it worked. Stay in this folder and in this terminal for all that follows.

## 1. Start an empty database

Everything that the app must know of this computer stands in one file, `.env`. This writes it, with a password that nobody knows:

```sh
umask 077
cat > .env <<END
APP__CORE__ENVIRONMENT=development
APP__CORE__SIGN_UP=true
APP__CORE__DATABASE_ENGINE=postgres
APP__CORE__DATABASE_HOST=127.0.0.1
APP__CORE__DATABASE_PORT=55432
APP__CORE__DATABASE_NAME=help_desk
APP__CORE__DATABASE_USER=help_desk
APP__CORE__DATABASE_PASSWORD=env:DB_PASSWORD
APP__CORE__DATABASE_TLS=false
DB_PASSWORD=$(openssl rand -hex 24)
END
```

- `env:DB_PASSWORD` says that the password stands in the variable `DB_PASSWORD`. The database gets it from the same line.
- `umask 077` keeps what you write in this terminal from the other accounts of the computer.
- Git ignores this file, so the password is never committed. Keep it that way in an app of your own.
- `development` counts only if it stands in the same place as the address of the database. So a file that was left behind never opens an app in production.

```sh
docker compose up --detach
```

With Podman: `podman compose up --detach`. It needs `podman-compose` or `docker-compose` as well, and `podman compose version` says whether one is there.

This starts PostgreSQL, which needs some seconds before it answers. It can be reached from this computer alone.

**Is a port taken?** For the database, write another number in place of `55432`, in `compose.yaml` and in `.env`. For the app, add `APP__CORE__PORT=3001` to `.env`.

**MariaDB** works as well. Start one yourself, and write its address and `APP__CORE__DATABASE_ENGINE=mariadb` in `.env`.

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
waiting migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/20261223204441-first.json
  Fix: Expand the database with the files of this release.
```

The app wrote nothing to the database. It waits, looks again after a second and then less and less often, and starts by itself once the tables are there. If it says
`waiting database.unavailable` first, the database is not ready, and it waits for that too. It says the same for a wrong password or a wrong name of the database, and says it only once. So if
nothing more happens, look at what stands behind `Fix`.

Waiting never ends by itself. Only a problem that waiting cannot solve ends the app, such as a port that is taken. It then says `error` instead of `waiting`.

You have one terminal so far, so stop the app with Ctrl+C.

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
help-desk is running at http://localhost:3000, after 0.9 seconds
```

You need the link in step 5. The app runs until you press Ctrl+C. Do that now: it closes the database and ends, and prints nothing more. Then start it a second time. It needs no other step:

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running at http://localhost:3000, after 0.9 seconds
```

## 5. Sign up

This time, leave the app running, and open a second terminal in the same folder. `LINK` is the link that your app shows, with its long end. `APP` is
the beginning of the same link, up to the number of the port. With another port, change it in both, or your password goes to another program:

```sh
APP=http://localhost:3000
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
umask 077
curl --silent --output /dev/null --cookie-jar .env.cookies "$LINK"
```

The file `.env.cookies` now says that this is you, on your own computer. Its name begins with `.env`, so git ignores it too. Without it, the app takes each request for one of a stranger. Ana signs up. This page spreads the answers over several lines, and the app sends each in one:

```sh
curl --silent --cookie .env.cookies "$APP/.auth/sign-up" --json '{ "address": "ana@example.com" }'
```

```json
{ "data": { "sent": true } }
```

There is no mail in development. The app shows the code in its window, in the first terminal:

```text
Mail to ana@example.com: Sign up for help-desk
  Your code: your-code-has-other-letters-than-this-one-x
  It counts once, for 7 days.
```

```sh
CODE=your-code-has-other-letters-than-this-one-x
curl --silent --cookie .env.cookies --cookie-jar .env.cookies "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password-here\" }"
```

```json
{ "data": { "user": "01a2a508-c8bc-7034-8e2d-76f95d840e0c" } }
```

A password needs at least 15 characters. One that is easy to guess is refused with `input.invalid`, and the answer says why: it is on a list of common passwords, it is one short text again and again, or it is little more than
the address or the name of the app. The code still counts after that, so send it again with another password.

Ana is signed in, and `.env.cookies` has the proof of it. But she may not do anything yet:

```sh
curl --silent --cookie .env.cookies "$APP/api/v1/tickets"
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

To have an account and to be a **member** are two things. Whoever runs the app decides who is a member, and with which role. That is you:

```sh
node add-member.ts ana@example.com agent
```

```text
This person is a member. A new member has the role agent, and an earlier one keeps the roles from before.
```

What an `agent` may do stands in `access/roles.ts`. The app goes on running, and the next request counts already.

## 6. Open a ticket

A request that changes something also says from which page it comes. A browser does this by itself, and refuses to lie about it. So no other website can use the cookie of Ana. With
`curl`, you write it:

```sh
curl --silent --cookie .env.cookies "$APP/api/v1/customers" --header "Origin: $APP" --json '{ "name": "Mia", "email": "mia@example.com" }'
```

```json
{ "id": "01a2a508-cc87-7427-b3b1-a5b29e7ea6b2", "version": 1 }
```

```sh
CUSTOMER=01a2a508-cc87-7427-b3b1-a5b29e7ea6b2
curl --silent --cookie .env.cookies "$APP/api/v1/tickets" --header "Origin: $APP" --json "{ \"subject\": \"The door does not close\", \"requester\": \"$CUSTOMER\" }"
```

```json
{ "id": "01a2a508-ccb7-71f8-a1f9-db4a30ac5224", "version": 1 }
```

Now stop the app with Ctrl+C, and start it again in the first terminal:

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running at http://localhost:3000, after 0.9 seconds
```

Each start has another link, so open the new one. Ana is still signed in, and the ticket is there:

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
curl --silent --output /dev/null --cookie .env.cookies --cookie-jar .env.cookies "$LINK"
curl --silent --cookie .env.cookies "$APP/api/v1/tickets"
```

```json
{
  "records": [
    {
      "id": "01a2a508-ccb7-71f8-a1f9-db4a30ac5224",
      "version": 1,
      "subject": "The door does not close",
      "priority": "normal",
      "requester": "01a2a508-cc87-7427-b3b1-a5b29e7ea6b2",
      "resolution": null,
      "status": "open",
      "createdAt": "2026-12-23T22:32:27.058Z",
      "createdBy": "01a2a508-cc2e-7a3b-8c93-492b945d1041",
      "updatedAt": "2026-12-23T22:32:27.058Z",
      "updatedBy": "01a2a508-cc2e-7a3b-8c93-492b945d1041"
    }
  ],
  "more": false
}
```

Stop the app again.

## 7. Add a field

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

The database does not have the new field yet. The app says so, and waits:

```sh
node run.ts
```

```text
waiting migration.not_applied
  This database does not have all migrations of this release yet.
  Where: migrations/20261223204452-phone.json
  Fix: Expand the database with the files of this release.
```

This time, leave it waiting, and expand the database in the second terminal. This adds the column and keeps every record. In those that were there, the phone number is empty:

```sh
node expand.ts
```

```text
The database is ready.
```

Within some seconds, the app in the first terminal starts by itself:

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
help-desk is running at http://localhost:3000, after 0.9 seconds
```

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
curl --silent --output /dev/null --cookie .env.cookies --cookie-jar .env.cookies "$LINK"
curl --silent --cookie .env.cookies "$APP/api/v1/customers"
```

```json
{
  "records": [
    {
      "id": "01a2a508-cc87-7427-b3b1-a5b29e7ea6b2",
      "version": 1,
      "name": "Mia",
      "email": "mia@example.com",
      "phone": null,
      "createdAt": "2026-12-23T22:32:27.009Z",
      "createdBy": "01a2a508-cc2e-7a3b-8c93-492b945d1041",
      "updatedAt": "2026-12-23T22:32:27.009Z",
      "updatedBy": "01a2a508-cc2e-7a3b-8c93-492b945d1041"
    }
  ],
  "more": false
}
```

Stop it with Ctrl+C.

## The same from the command line

The small files show what happens. Inside the clone, the command line does the same. Run it in the folder of the app:

| File               | Command                                   |
| ------------------ | ----------------------------------------- |
| `lock.ts`          | `npx fw-dev resolve`                      |
| `plan.ts`          | `npx fw-dev migrate plan`                 |
| `finish.ts <name>` | `npx fw-dev migrate finish --name=<name>` |
| `expand.ts`        | `npx fw-dev migrate expand`               |
| `run.ts`           | `npx fw-dev start`                        |

`migrate plan` also shows each change and what it costs, such as `add customer (app): instant`. `migrate expand` sends the password of the database to the host that the app names, so use it only for an app that you trust.
`npx fw-dev --help` names all commands.

## Clean up

This removes the database with everything in it, and the folder:

```sh
docker compose down --volumes
cd ..
rm -r help-desk
```

With Podman, the first line is `podman compose down --volumes`. It can print an error about `rootless netns` and still remove everything:
`podman ps --all` then no longer shows the database.
