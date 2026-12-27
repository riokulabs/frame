# Documentation

For developers who know TypeScript and HTTP. Each page is about one thing and begins with the code.

## Start

- [Introduction](./introduction.md): what it is, and the same small app here and in NestJS
- [Getting started](./getting-started.md): from nothing to an app with data, a route and a test
- [Sign in with curl](./sign-in-with-curl.md): try your app as somebody with a role
- [An app, file by file](./app-files.md): each folder and file, and what belongs there
- [What is not there yet](./not-there-yet.md): the gaps, and what you can do today

## Routes

- [Routes](./core/routes.md): address, input, answers, who may call, changing data
- [How a request runs](./routes/how-a-request-runs.md): each step from the address to the answer
- [Open and signed routes](./routes/open-and-signed.md): for everybody, and for Stripe, GitHub and others
- [Rules around routes](./routes/around.md): roles, limits and code for many routes at once
- [Load before a route](./routes/load.md): fetch the record in the address once, for many routes
- [Limits](./routes/limits.md): how often, and who counts together
- [Pages, files and redirects](./routes/answers.md): everything that is no JSON
- [Change a ready-made address](./routes/ready-made.md): add to it, put your own there, or close it

## Your code

- [Services](./core/services.md): code that routes and jobs share, with the rights of the caller
- [Clients and secrets](./core/clients-and-secrets.md): what is made once for the whole app, with its key
- [Actions](./core/actions.md): a change with a name, for routes, jobs, tests and REST
- [Hooks](./core/hooks.md): code before an action, also one that you did not write

## Data

- [Collections and fields](./data/collections.md): describe your data, each type of field, names and IDs
- [States](./data/states.md): a status that changes only in steps, and can lock a record
- [Reading](./data/reading.md): find, count, page through and add up
- [Relations](./data/relations.md): records that belong together, and finding one by the other
- [Saving](./data/saving.md): create and change records, and two people at once
- [Deleting and restoring](./data/deleting.md): the trash, and what goes along
- [History](./data/history.md): who changed what, and when
- [Amounts of money](./data/money.md): calculate, round and show them
- [Booking something once](./data/booking.md): a tent, a seat or a chair that never goes to two people
- [Migrations](./data/migrations.md): change the tables while the app runs
- [Several companies](./data/companies.md): one app for many customers

## People

- [Signing up and in](./people/signing-in.md): address and password, a new password, signing out
- [Members](./people/members.md): who is in the company, and who gives roles
- [Roles and grants](./people/roles.md): what a role may do, with which records and fields
- [Restrictions](./people/restrictions.md): what nobody may do, whatever their role
- [Tokens](./people/tokens.md): access for a program

## Work that happens later

- [Jobs](./core/jobs.md): start, retry, change data, test, and find what failed
- [Events](./core/events.md): what follows a change, and events of your own
- [Work at fixed times](./core/fixed-times.md): each morning, each Monday, every 15 minutes

## Plugins

- [Use a plugin](./plugins/using.md): add one, say what it may do, update it and take it out
- [Write a plugin](./plugins/writing.md): its files, its key, what it can bring, and settings
- [What a plugin may do](./plugins/rights.md): its role, whose rights count, and the yes of the app
- [Hooks and jobs of a plugin](./plugins/hooks-and-jobs.md): take part in an action, and work that happens later
- [Services by a common name](./plugins/capabilities.md): several plugins for one job, and the app chooses
- [Test a plugin](./plugins/testing.md): in an app that enables it

## Other programs

- [REST](./programs/rest.md): the ready-made addresses of each collection, lists, questions and changes
- [A web page with React or Vue](./programs/web-pages.md): sign in from a page at its own address, and ask the app

## Working on an app

- [Developing](./working/developing.md): `dev`, what its window says, types, and what to run before a commit
- [Tests](./working/tests.md): the real app on a real database, with people, a clock and jobs
- [Errors](./working/errors.md): how one looks, how to say no, and where to find the reason

## Online

- [Settings and secrets](./online/settings.md): variables, `.env`, passwords, and what production needs
- [Behind a proxy](./online/proxy.md): Caddy and nginx, `https`, and who is asking
- [Logs](./online/logs.md): find a failed request by its number
- [Numbers for your monitoring](./online/numbers.md): requests, jobs and the database, sent by OpenTelemetry
- [The parts of one request](./online/traces.md): what a slow request spent its time on
- [Use every processor](./online/processes.md): several processes behind one port
- [Is it running?](./online/health.md): ready or not, `state`, and replacing a version
- [Inside another server](./online/inside-another-server.md): the app in Node.js, Express, Hono or Next.js
- [When something goes wrong](./online/when-something-goes-wrong.md): from what you see to the reason

## Examples

- [Invoicing](./examples/invoicing.md): from the work on a project to an invoice that is paid, file by file
- [Tent rental](./examples/tent-rental.md): give each thing out once, without code

## Reference

- SDK: [`job`](./reference/sdk/job.md)
- [Settings](./reference/settings.md): each variable, its values and its default
- [Types of fields](./reference/field-types.md): what `type` can be in a schema file
- [Log events](./reference/log-events.md): what each line of the log means, and what to do
- [Commands](./reference/cli/all.md): what all of them do, and their exit codes
  - [`check`](./reference/cli/check.md) · [`create`](./reference/cli/create.md) · [`dev`](./reference/cli/dev.md) · [`env`](./reference/cli/env.md) · [`jobs`](./reference/cli/jobs.md) · [`key`](./reference/cli/key.md) · [`member`](./reference/cli/member.md)
  - [`migrate`](./reference/cli/migrate.md) · [`resolve`](./reference/cli/resolve.md) · [`routes`](./reference/cli/routes.md) · [`start`](./reference/cli/start.md) · [`state`](./reference/cli/state.md) · [`types`](./reference/cli/types.md) · [`workspace`](./reference/cli/workspace.md)
