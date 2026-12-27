# testing

Opens an app for a test, in a database of its own, and runs the tests of an app on each kind of database. It also holds the shape of a report on a provider, which nothing fills yet.

Only tests use this package, so list it under `devDependencies`. Code that runs in an app may not import it.

## Open an app

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(import.meta.dirname);

test("a new ticket is open", async () => {
  const { system } = await app.workspace();
  const { id } = await system.run("ticket.create", { title: "The printer is out of paper" });
  assert.deepEqual(await system.run("ticket.isOpen", { ticket: id }), { open: true });
});
```

- `testApp(folder)` makes a new database, with the tables of the app. An app without a folder `migrations/` gets its tables from
  its schema, and nothing is written into its folder.
- `workspace()` gives a new workspace. Take one for each test: nothing in it is seen by another one.
- Time stands still, from `2026-01-05T09:00:00.000Z` on. `app.clock.set("2027-01-06T09:00:00Z")` sets it, also back, and
  `app.clock.now` says it. `ctx.now` and each time that the framework saves come from this clock.
- **No job runs by itself.** `app.settle()` runs all that are due, in every workspace, one after another, and
  `app.settle({ after: "30 days" })` moves the clock first, in one step. So a whole test that nothing went wrong is
  `assert.deepEqual(await app.settle(), [])`.
- The list has each job that was tried and did not come to its end, with its `code` and the `error` as it was thrown. `waiting`
  means that it is tried again: 5 seconds later, then 10, then 20, up to an hour, counted from the new time. So
  `settle({ after: "5 seconds" })` runs the second try. `failed` means that nobody tries it again. Nothing is told twice.
- Jobs that start each other for ever come to an end: with the 33rd of one name in a chain, the job that starts it has failed with
  `job.too_many`.
- `settle` throws if a job needs more than 10 seconds, or if 1,000 jobs have run and there are still more.
- **A member has always just signed in,** so they can give roles and make tokens if their own roles allow it:
  `const { secret } = await ana.run("core.token.create", { name: "shop", scope: "read" })`. Send it as `stranger`, with the header
  `authorization: Bearer <secret>`. A token ends by the clock of the database, and not by that of the test.
- Two runs of the same test get the same IDs. What your own code takes from the computer, such as `Date.now()`, stays different.
- `system` may do everything that a role can allow. A restriction stops it too.
- `member({ roles: ["agent"] })` makes a member with these roles of the app and gives a client that asks as this one. `name` is
  optional, and `core.owner` works in every app. Any other role gives `test.unknown_role`, and then there is no member.
- `run` gives the output, or throws an `ActionError` with the code. `tryRun` gives the answer, and does not throw for a refusal.
- `get("ticket", id)` gives a record as this member may read it, and `find({ from: "ticket", sort: ["title"] })` a page of them. The
  answers are those of the REST API. A record that they may not see gives `data.not_found`, like one that is not there.
- **A member calls an address:** `await ana.get("/projects/7/summary")`, and `query`, `post`, `put`, `patch` and `delete` in the
  same way. The answer is the `Response` that a program outside would get: the real route, the rules around it, its limits and
  its checks, and nothing listens on a port. A refusal is an answer too, and is not thrown.
- `stranger` of a workspace calls an address without being signed in: `await acme.stranger.get("/hello")`.
- `ana.post("/projects", { body: { name: "Harbor" } })` sends JSON. A text and bytes are sent as they are. `headers` and `from`,
  the address of the sender, are optional.
- Each workspace is the one company of the app there, so the address names none. Its requests are counted by themselves, and by
  the clock of the test: after a limit is reached, `app.clock.set` makes room again.
- What went wrong in a route is written to standard error, with its place. The answer says no more than in production.
- **A message that another program signs,** such as one of Stripe: `await acme.stranger.post("/webhooks/stripe", { body, signed: true })`.
  It is signed for the route at this address, at the time of the test. The kit makes the secret of such a route of the app, so
  nobody needs the real one. Without `signed`, the message is refused as in a running app.
- The addresses below `/.auth/`, for signing up and in, are not there in a test: `member` makes somebody who is signed in already.
- From `testApp` on, the test reaches nothing but its database: a connection, a datagram or looking up a name gives
  `test.outside_call`, also in the test file itself and for a server on the same computer. Put a plugin in the place of the real
  one that gives the answer without a network. This stops mistakes, and no code that wants to get out. It does not stop other
  programs and workers that the app starts.
- One gap: `lookup`, `lookupService`, `reverse` and each `resolve` of `node:dns` still work for whoever imports them by their
  name, as in `import { lookup } from "node:dns"`, before `testApp` and after it. The same goes for `node:dns/promises` if
  something imported it before `testApp`. The connection that follows is refused, but the name itself can carry data out, to a
  name server.
- The database is removed when the tests of the file are over. A script without tests has to call `close()`.

## Run your tests on each kind of database

```ts
import { checkConformance, showTestReport } from "@unpublished/testing";

const report = await checkConformance("/path/to/app");
console.log(showTestReport(report));
```

- It runs each file in `tests/` of the app that ends in `.test.ts` or `.test.js`, on every server of the list below. `tests` names
  another folder: `checkConformance(app, { tests: "/path" })`.
- Each file runs in a process of its own, for each server. In it, a connection, another program and a worker are refused, and each
  try is told, also when the code catches the error.
- `result` is `passed` only when every test ran and succeeded on PostgreSQL and on MariaDB. Without one of the two, with a test that
  is skipped or marked as `todo` or `only`, or when no test asks the app for anything, it is `untested`. That there is no Galera is only said.
- With two servers or more, it compares what each call of a client answered, and what the workspaces of a test hold at its end: the
  records and their history. The first difference in a test is told as `conformance.different`, with what was sent and what each
  server gave. So a list in another order is found, also when your test looks only at its length.
- With two servers or more, it also saves values that databases treat differently, for each field of each collection: capitals, a
  space at the end, letters of other languages, the largest number, the 29th of February. It reads each one, asks for it with every
  comparison that the type has, and sorts by the field in pages of two. You write nothing for that, and a new field is tried by
  itself. `thing` of such a problem says what differs, such as `Sorting`. A field that takes longer than
  60 seconds, or ends the process, is told as `conformance.no_answer`, and the next one is still tried. A field of
  which no record could be saved, for example because a hook refuses each one, is `untested`.
- What differs runs twice more. An answer that is another one each time, such as a random number, counts as `untested`. An ID that
  your code makes by chance is no difference, and neither is the mark of a next page or the secret of a new token.
- Nothing is compared for a test that has two calls under way at the same moment, because who wins may differ, nor for a later test with the same workspace. Of an answer in
  pieces, only that it came in pieces. A call outside a test, such as in `before`, is not compared either. The report says how many tests were not compared, or only in part, and why. That does not change the
  result.
- A call that has no answer after 10 seconds, and a file that is not over after 60, have failed. The file then runs again without
  the test that hung or ended the process, so you also hear of the others. It runs ten times at most.
- This finds mistakes. Code that wants to look as if it passed can do that.
- The database that a setup names has to be empty. If one is not, nothing runs.
- One gap: a plugin that imports `fsync` or its like by name from `node:fs` is refused in these processes. `writeFile` with `flush`
  and `sync()` of an open file work, and do nothing.
- A process that had to be stopped leaves its database behind, and it is removed at once. If the server does not do that, the report
  says how its name begins, and a later run removes it after 24 hours.

## Find out whether one customer can tell what another one has

```ts
import { checkLeaks, showTestReport } from "@unpublished/testing";

const report = await checkLeaks("/path/to/app");
console.log(showTestReport(report));
```

- It asks each action of the app twice for a workspace called Acme: while there is no other workspace, and while another one, Birch,
  has records. Every difference in an answer is a leak: a title, a count, the order of a list, the text of an error. Then it does the
  same with the names exchanged.
- The requests have an ID of Birch in each place for one, each text and all other values that Birch has used, such as a number or a
  day, and the whole input of Birch. `system` asks, and then a member with every role of the app.
- After each request, all rows of Birch have to be as before.
- What differs is asked again in new databases. An answer that is another one each time, such as a random number, is no leak, but the
  action counts as not tried.
- `result` is `passed` only when each action was tried. For one that was not, give a sample (see below). The actions of the framework
  itself, such as `core.role.give`, are left out: the framework tests them.
- The report says whose value stood in a request, and at which place the answers differ. It shows no value of a workspace.
- It uses one server of the list: that of `APP_TEST_SETUP`.
- It calls no route of the app, because no program can guess what one needs. The report says how many there are. Test them yourself,
  with a member of two workspaces.
- What an action still changes after its answer, it finds only by luck. It does not see how long an answer takes, what goes to a log or
  into a file, and what is mixed up only when two workspaces ask at the same moment.

## Name a database server

An app that `create` made has this already: `.env.tests.json` in its folder names the server of `compose.yaml`, and Git ignores it. So
`npm test` works as soon as the database runs.

For any other server, write a file with a list, outside the repository, because it holds passwords:

```json
[{ "engine": "postgres", "host": "127.0.0.1", "port": 5432, "database": "tests", "user": "tests", "password": "..." }]
```

| Variable               | What it says                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `APP_TEST_SETUPS_FILE` | The path of this file. It wins over `.env.tests.json`        |
| `APP_TEST_SETUP`       | The place in the list, counted from 1. Without it, the first |

The database that it names has to be empty, and the user may create databases. A server on another computer needs a `ca`, its
certificate as text.

The database settings of the app are never used. The `.env` of the app is not read: a plugin that needs a setting gets it from the
variables of the test.

## Give a sample for an action

A test that tries every action by itself makes an input from the definition of each. That is not enough for an action that needs
something special, such as a rental that is late. Give a sample for it in `samples.ts`, in the folder of your tests:

```ts
import { defineSamples } from "@unpublished/testing";

export default defineSamples({
  async "overdue.remind"(workspace) {
    const rental = await workspace.system.run("rental.create", { name: "Zoé", due: "2026-01-04" });
    return { input: { rental: rental.id } };
  },
});
```

Each sample gets a new workspace. `system` asks, unless the sample also gives a member as `as`. A name that no action has gives
`test.invalid_samples`.
