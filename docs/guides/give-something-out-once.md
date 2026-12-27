<!-- A test runs the commands on this page, so review a change here like code. -->

# Give something out once

> **There is a newer page about this:** [Booking something once](../../site/data/booking.md).

Two people see that the last tent is free, and both say yes to a customer. This page shows how your app never does that, with one line in a schema file: `takes`. You rent out tents and chairs in an example that is ready. Then you add the line to records that are there already.

A test follows this page from top to bottom on PostgreSQL and on MariaDB, so it stays true.

## What does not work yet

- **You cannot install the framework.** Its packages are not published, so this works only inside a clone of this repository. The names `@unpublished/…` and `fw-dev` will change.
- **There is no license.** You may read the code, but not use it ([README](../../README.md)).
- **A collection with `takes` cannot be removed** from the app.

## Before you begin

You need git, Node.js 26.15.1 or a later 26.x, curl 7.82 or later, and Docker. The commands are for the shell of Linux and macOS.

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
cd examples/tent-rental
```

## 1. Say what a booking takes

This is the whole of it. It stands in [`schema/booking.json`](../../examples/tent-rental/schema/booking.json), beside the fields:

```text
"takes": [{ "id": "tak_booking_tent", "thing": "tent", "during": "period", "after": 120 }]
```

| Key      | Meaning                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `id`     | You make it up once, with `tak_` in front. It belongs to this line for good, and no other one can have it later       |
| `thing`  | The field that points to what is given out                                                                            |
| `during` | The field with the time, of the type `period`. Without it, the thing is taken until the record is deleted or canceled |
| `after`  | Minutes for which it stays taken afterwards. Here, a tent is cleaned for two hours                                    |

There is no code for it. Every way to save a booking keeps to it: the addresses of the app, your own actions, jobs and plugins.

## 2. Start the example

The first command writes `.env`, with passwords for your computer alone. With `--engine=mariadb`, write `docker compose --file compose.mariadb.yaml` in place of `docker compose`. All the rest is the same.

```sh
npx fw-dev env create --engine=postgres
```

```text
Wrote .env and .env.tests.json, with new passwords for this computer alone.

Whoever signs up may do nothing yet. Name a role for them in APP__CORE__SIGN_UP_ROLE, if a stranger may have it.

Look at "git status" before the next commit: neither of the two may stand there.
"docker compose up --detach --wait" now starts a new, empty database. An older one of this app is still there, untouched.
Then "fw-dev migrate expand" and "fw-dev start". "fw-dev member add" lets somebody in who has signed up.
```

```sh
docker compose up --detach --wait
```

```sh
npx fw-dev migrate expand
```

```text
Brought to the database:
  migrations/20261226192507-first.json
```

```sh
npx fw-dev start
```

```text
tent-rental 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, tent_rental@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
tent-rental is running at http://localhost:3000, after 1.0 seconds
```

Leave it running. In a second terminal, go to the same folder and sign up as Ana, who runs the shop. Your link is another one:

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

No mail is sent in development. The code stands where the app runs, below the lines for your requests:

```text
Mail to ana@example.com: Sign up for tent-rental
  Your code: your-code-has-other-letters-than-this-one-x
  It counts once, for 7 days.
```

```sh
CODE=your-code-has-other-letters-than-this-one-x
curl --silent --output /dev/null --cookie .env.ana --cookie-jar .env.ana "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password-here\" }"
npx fw-dev member add --address=ana@example.com --roles=clerk
```

```text
member:01a2b3dc-e0a0-7083-841b-a15d3c1395cb
```

## 3. Book a tent

Ana adds a tent:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/tents" --header "Origin: $APP" --json '{ "name": "Lodge" }'
```

```json
{ "id": "01a2b3dc-e130-7334-934f-72e365d5893d", "version": 1 }
```

`TENT` is the ID that you got. She books it from Saturday to Monday, 10:00. All days on this page lie far ahead, because section 6 counts only what is not over yet:

```sh
TENT=01a2ab40-7938-7efc-9699-718abd2901b1
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-04T10:00:00Z\", \"end\": \"2099-07-06T10:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-e16a-74a1-b0f8-b3f8f6bcc43e", "version": 1 }
```

Somebody else wants it from Sunday on:

```sh
BOOKING=01a2ab40-7938-7efc-9699-718abd2901b2
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-05T10:00:00Z\", \"end\": \"2099-07-08T10:00:00Z\" } }"
```

```json
{
  "title": "It is taken.",
  "status": 409,
  "code": "allocation.taken",
  "request": "2bfd9d87597f6d88e6a568039a334acc",
  "retry": false,
  "fields": ["tent", "period"]
}
```

The answer names the fields of the request that did not go together. It never says who has the tent or until when, because whoever asks may not be allowed to see the other booking. If a thousand people ask at the same moment, one gets it, with any number of servers.

Nothing of the second booking was saved:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/bookings?select=status"
```

```json
{
  "records": [
    {
      "id": "01a2b3dc-e16a-74a1-b0f8-b3f8f6bcc43e",
      "version": 1,
      "status": "booked"
    }
  ],
  "more": false
}
```

The first one ends on Monday at 10:00. At 11:59, the tent is still being cleaned:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-06T11:59:00Z\", \"end\": \"2099-07-08T10:00:00Z\" } }"
```

```json
{
  "title": "It is taken.",
  "status": 409,
  "code": "allocation.taken",
  "request": "e5606d7adf9ba27b757880960647d364",
  "retry": false,
  "fields": ["tent", "period"]
}
```

At 12:00 it is free:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-06T12:00:00Z\", \"end\": \"2099-07-08T10:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-e20f-7e97-8d25-9c376c260a75", "version": 1 }
```

## 4. Give it back

A booking takes nothing any more once its state has the category `canceled`. In this example, the transition `cancel` leads there. `If-Match` says which version of the booking Ana has seen:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/bookings/$BOOKING/cancel" --header "Origin: $APP" --header 'If-Match: "1"' --request POST
```

```json
{ "id": "01a2b3dc-e16a-74a1-b0f8-b3f8f6bcc43e", "version": 2, "status": "canceled" }
```

Now the first weekend is free again:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-04T10:00:00Z\", \"end\": \"2099-07-06T10:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-e27d-7b1c-95c4-b648de49ac18", "version": 1 }
```

Deleting a booking gives the tent back too. A state in the category `done` does not: a tent that was brought back early stays taken until its time is over.

## 5. Give out some of many

Nobody cares which of ten chairs they get. In [`schema/loan.json`](../../examples/tent-rental/schema/loan.json), `of` names the number that the stock has, and `amount` how many of them a loan takes:

```text
"takes": [{ "id": "tak_loan_chairs", "thing": "stock", "of": "chairs", "amount": "chairs", "during": "period" }]
```

```sh
curl --silent --cookie .env.ana "$APP/api/v1/stocks" --header "Origin: $APP" --json '{ "name": "Folding chairs", "chairs": 10 }'
```

```json
{ "id": "01a2b3dc-e2ad-76c7-8d36-b0e71e875314", "version": 1 }
```

Six of them go out for the weekend:

```sh
STOCK=01a2ab40-7938-7efc-9699-718abd2901b3
curl --silent --cookie .env.ana "$APP/api/v1/loans" --header "Origin: $APP" --json "{ \"stock\": \"$STOCK\", \"chairs\": 6, \"period\": { \"start\": \"2099-07-04T10:00:00Z\", \"end\": \"2099-07-06T10:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-e2d3-73c4-9855-2118babde59f", "version": 1 }
```

Five more are too many on Sunday:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/loans" --header "Origin: $APP" --json "{ \"stock\": \"$STOCK\", \"chairs\": 5, \"period\": { \"start\": \"2099-07-05T10:00:00Z\", \"end\": \"2099-07-08T10:00:00Z\" } }"
```

```json
{
  "title": "It is taken.",
  "status": 409,
  "code": "allocation.taken",
  "request": "57cd16ebe181076586c64f96eeef680b",
  "retry": false,
  "fields": ["stock", "period", "chairs"]
}
```

And four are not:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/loans" --header "Origin: $APP" --json "{ \"stock\": \"$STOCK\", \"chairs\": 4, \"period\": { \"start\": \"2099-07-05T10:00:00Z\", \"end\": \"2099-07-08T10:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-e325-7bb7-9fe0-de54d3cd35cb", "version": 1 }
```

**Seats are the third kind.** There, it matters which one it is. `value` names the field with the seat, a text or an `enum`:

```text
"takes": [{ "id": "tak_ticket_seat", "thing": "event", "value": "seat" }]
```

`A12` and `a12` are the same seat then.

## 6. Add it to records that are there already

Tents get torn, so Ana wants to write down repairs. At first you do not think of `takes`:

`schema/repair.json`:

```json
{
  "format": 1,
  "id": "col_repair",
  "name": "repair",
  "plural": "repairs",
  "scope": "workspace",
  "fields": [
    {
      "id": "fld_repair_tent",
      "name": "tent",
      "type": "relation",
      "target": "tent",
      "required": true,
      "onDelete": "restrict",
      "personal": false
    },
    { "id": "fld_repair_period", "name": "period", "type": "period", "required": true, "personal": false }
  ]
}
```

She needs the right to it. One role more, in a file of its own:

`access/workshop.ts`:

```ts
import { allow, defineRole } from "@unpublished/sdk";

export const mechanic = defineRole("mechanic", {
  grants: [allow("tent.read"), allow("repair.read"), allow("repair.create"), allow("repair.update")],
});
```

Stop the app with Ctrl+C. Then bring the change to the database, and start it again:

```sh
npx fw-dev migrate plan
```

```text
Planned in migrations/next.json:
  add repair (app): instant
```

```sh
npx fw-dev migrate finish --name=repairs
```

```text
Finished: migrations/20261226193849-repairs.json. Commit it.
```

```sh
npx fw-dev migrate expand
```

```text
Brought to the database:
  migrations/20261226193849-repairs.json
```

```sh
npx fw-dev start
```

```text
tent-rental 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, tent_rental@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
tent-rental is running at http://localhost:3000, after 1.0 seconds
```

The link is another one now. Ana gets the second role, and writes down a repair for the Sunday on which the tent is booked:

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
APP=http://localhost:3000
curl --silent --output /dev/null --cookie .env.ana --cookie-jar .env.ana "$LINK"
npx fw-dev member add --address=ana@example.com --roles=mechanic
```

```text
member:01a2b3dc-e0a0-7083-841b-a15d3c1395cb
This person was a member already. Now they also have: "mechanic". Their name is as before.
```

```sh
curl --silent --cookie .env.ana "$APP/api/v1/repairs" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-05T10:00:00Z\", \"end\": \"2099-07-05T18:00:00Z\" } }"
```

```json
{ "id": "01a2b3dc-fdd9-736d-a252-210fd4bee8df", "version": 1 }
```

Nobody stopped her, and now a customer has a tent that lies in the workshop. A repair has to take the tent too. Write one line more:

`schema/repair.json`:

```json
{
  "format": 1,
  "id": "col_repair",
  "name": "repair",
  "plural": "repairs",
  "scope": "workspace",
  "takes": [{ "id": "tak_repair_tent", "thing": "tent", "during": "period" }],
  "fields": [
    {
      "id": "fld_repair_tent",
      "name": "tent",
      "type": "relation",
      "target": "tent",
      "required": true,
      "onDelete": "restrict",
      "personal": false
    },
    { "id": "fld_repair_period", "name": "period", "type": "period", "required": true, "personal": false }
  ]
}
```

Bookings and repairs name the same tent, so they count against each other. The app can go on running while you bring this to the database. `fw-dev dev` does not do this step for you, because it never changes a table:

```sh
npx fw-dev migrate plan
```

```text
Planned in migrations/next.json:
  add repair tak_repair_tent (app): works through every record
```

```sh
npx fw-dev migrate finish --name=repairs-take-tents
```

```text
Finished: migrations/20261226193856-repairs-take-tents.json. Commit it.
```

```sh
npx fw-dev migrate expand
```

```text
error migration.given_out_twice
  More is given out already than there is: 2 records take something at the same time as others. So 20261226193856-repairs-take-tents cannot promise that each thing goes to one of them.
  Where: migrations/20261226193856-repairs-take-tents.json, takes: tak_repair_tent
  Fix: Move or cancel some of these records, and run this again. What is over does not count.
```

**The framework does not make a promise that is broken already.** The booking and the repair want the tent at the same time: these are the two records. It names none, because this can stand in a log that others read. Nothing was changed, and the app still answers. Ana looks for the repair, and moves it behind the booking of the next days:

```sh
curl --silent --cookie .env.ana "$APP/api/v1/repairs?select=period"
```

```json
{
  "records": [
    {
      "id": "01a2b3dc-fdd9-736d-a252-210fd4bee8df",
      "version": 1,
      "period": {
        "start": "2099-07-05T10:00:00.000Z",
        "end": "2099-07-05T18:00:00.000Z"
      }
    }
  ],
  "more": false
}
```

```sh
REPAIR=01a2ab40-7938-7efc-9699-718abd2901b4
curl --silent --cookie .env.ana "$APP/api/v1/repairs/$REPAIR" --header "Origin: $APP" --header 'If-Match: "1"' --request PATCH --json '{ "period": { "start": "2099-07-09T10:00:00Z", "end": "2099-07-09T18:00:00Z" } }'
```

```json
{ "id": "01a2b3dc-fdd9-736d-a252-210fd4bee8df", "version": 2 }
```

```sh
npx fw-dev migrate expand
```

```text
Brought to the database:
  migrations/20261226193856-repairs-take-tents.json
```

Stop the app with Ctrl+C, and start it with the new line:

```sh
npx fw-dev start
```

```text
tent-rental 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, tent_rental@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
tent-rental is running at http://localhost:3000, after 1.0 seconds
```

From now on, nobody books the tent while it is repaired:

```sh
LINK=http://localhost:3000/.try/your-link-ends-with-other-letters-each-time
APP=http://localhost:3000
curl --silent --output /dev/null --cookie .env.ana --cookie-jar .env.ana "$LINK"
curl --silent --cookie .env.ana "$APP/api/v1/bookings" --header "Origin: $APP" --json "{ \"tent\": \"$TENT\", \"period\": { \"start\": \"2099-07-09T12:00:00Z\", \"end\": \"2099-07-12T10:00:00Z\" } }"
```

```json
{
  "title": "It is taken.",
  "status": 409,
  "code": "allocation.taken",
  "request": "2bd580ad4f9e09259c337aac06b3b8dc",
  "retry": false,
  "fields": ["tent", "period"]
}
```

## 7. When the promise holds

**While a server of the older release still runs, it can give the tent to somebody a second time:** it knows nothing of the new line. The new release alone does not. So the promise holds from the moment when you [finish the migration](./finish-a-migration.md), which shuts the older release out. That counts everything once more, and stops with the same message if something was given out twice meanwhile. It is possible a day after `expand`:

```sh
npx fw-dev migrate contract --try
```

```text
This would be finished:
  migrations/20261226193849-repairs.json
    Not now, migration.too_early: The migration 20261226193849-repairs was expanded less than 24 hours ago.
    Wait until 2026-12-27T19:38:50.325Z, by the clock of the database.
  migrations/20261226193856-repairs-take-tents.json
    repair.tak_repair_tent never gives out more than there is
    Not now, migration.too_early: The migration 20261226193856-repairs-take-tents was expanded less than 24 hours ago.
    Wait until 2026-12-27T19:38:58.429Z, by the clock of the database.
No older release of the app can use the database afterwards.
Nothing was changed.
Run it in a terminal to see the name of the database.
```

In a terminal, you also see the name of the database. If you need the promise from the first minute, stop the older release before you start the new one.

## What to know when you write code

- **Your code cannot catch `allocation.taken`.** The framework looks when your action is over, at what all of its changes come to together. So an action can let two bookings change places. If the tent is taken, nothing of the action is saved.
- **A job that hears it has failed at once,** and is not tried again: the next try would hear the same.
- **One action asks for 20 things at most.**
- **A booking without an end takes the tent from its start on, for good.** A `period` may have an empty `end`. Then nobody else gets the tent until the booking is changed, canceled or deleted. If customers book by themselves, let them do it through an action of yours that asks for an end.
- **If very many ask for the same thing at once,** some may hear `system.busy`. Nothing was decided then, so they can send the same request again.
- **A number that you make smaller takes nothing back.** If six chairs are out for a weekend and you write down that there are only five, nobody gets another one for that weekend. For the one after it, five are free at once.
- **A line keeps the fields that it names.** For another field, write a new line with a new `id`. `after` can change at any time, and counts for what is given out from then on.

## Clean up

Stop the app with Ctrl+C. This removes the database with everything in it, and what you added to the example:

```sh
docker compose down --volumes
rm .env .env.tests.json .env.ana schema/repair.json access/workshop.ts migrations/*-repairs*.json
```

## Where to read on

| What                                        | Where                                                   |
| ------------------------------------------- | ------------------------------------------------------- |
| Every key of `takes`, and what is behind it | [RFC 40](../rfcs/0040-giving-out-once.md)               |
| Collections, fields and states              | [Describe your data](./describe-your-data.md)           |
| The two parts of a migration                | [Finish a migration](./finish-a-migration.md)           |
| The addresses that each collection has      | [Call your app over REST](./call-your-app-over-rest.md) |
