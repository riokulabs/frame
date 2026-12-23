# RFC 33: Testing an app

Status: accepted

Stories: S-053.1 to S-053.4, S-024.2

Decisions used: DAT-01, DAT-15, DAT-08, DEV-08, EVO-09, CON-16, FND-05, FND-10, TEN-02

Decisions added or changed: none

## Summary

An author writes tests that call an app as its people do, on a real database. The same tests, and many that nobody has to write, then run on each kind of database, and the answers are compared. That is the **conformance test**. The **leak test** asks everything twice for Acme: once while Birch is empty, and once while Birch is full. If Acme can tell the difference, something leaks.

Both grow with the framework: whoever adds a new way to a record adds it to the list of rule 40.

## Example

Mia's plugin has a small app of its own in `tests/app/`, with an `app.config.json` that enables `overdue`. Her test:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { testApp } from "@scope/testing";

const app = await testApp(`${import.meta.dirname}/app`);

test("a rental is late on the day after", async () => {
  const shop = await app.workspace();
  const ana = await shop.member({ roles: ["clerk"] });
  const rental = await ana.run("rental.create", { name: "Zoé", due: "2027-01-05" });
  app.clock.set("2027-01-06T09:00:00.000Z");
  const late = await ana.run("overdue.list", {});
  assert.deepEqual(late, { rentals: [rental.id] });
});
```

`overdue.remind` needs a rental that is late, which no program can guess. So she gives a sample, in `tests/samples.ts`:

```ts
import { defineSamples } from "@scope/testing";

export default defineSamples({
  async "overdue.remind"(shop) {
    const rental = await shop.system.run("rental.create", { name: "Zoé", due: "2026-01-04" });
    return { input: { rental: rental.id } };
  },
});
```

`await checkConformance("/srv/overdue/tests/app", { tests: "/srv/overdue/tests" })` gives, as text:

```
conformance: failed
  postgres 16.15    tried
  mariadb 11.8.10   tried
  galera            not tried

error conformance.different
  overdue.list gives different answers.
  Test: overdue.test.ts, "a rental is late on the day after", call 2
  Sent: {}
  postgres 16.15: { "rentals": ["<id 1>"] }
  mariadb 11.8.10: { "rentals": [] }
  Where: overdue: actions["overdue.list"]
  Fix: compare the texts in the same way on both, or say which database the plugin supports.
```

## Rules

### Setups

1. A **setup** is a database server that tests may use. The file that `APP_TEST_SETUPS_FILE` names lists them, as JSON of the form `TestSetup` below. The kit starts no server.
2. The server itself says what it is: `postgres` or `mariadb` with its version, or `galera` when it is a MariaDB whose cluster has at least three members. A server of another kind than its `engine`, or of a version that RFC 16 refuses, gives the code of RFC 16.
3. The database that a setup names has to be empty: without a table, a view or a routine. Otherwise the run gives `conformance.not_empty`, and nothing was written. So nobody points it at a database that is in use by mistake.
4. The kit makes its own databases beside that one. Their names are `test_` and 16 random hexadecimal digits. The first table in each is `sys_test`, with the time at which it was made. Everything else happens in these databases only.
5. A run removes its databases at its end. Before it begins, it also removes those with such a name whose `sys_test` is older than 24 hours. One without that table is never touched.
6. Without a setup, `testApp` throws `test.no_setup`, and both tests of this RFC give "untested" with that code.

### An app under test

7. `testApp(folder)` prepares the app of that folder with `prepareApp` (RFC 20). `core` gets its database from the setup, whatever the settings say. Problems are thrown as one error, which shows them as `runApp` would.
8. If the app has `migrations/`, its database is made by them (RFC 19). Otherwise one migration is made from the model, in an empty folder outside the app, and run. So the app of a plugin needs none.
9. One call of `testApp` is one database. It uses the setup whose place in the list is in `APP_TEST_SETUP`, and otherwise the first.
10. `openApp` in `runtime` puts the parts of an app together, for `runApp` and for this kit. The kit gives it a database, a clock, a source of IDs, and who the members are. There is no other difference to a running app: access rules, hooks, transactions and history are the real ones.
11. The clock stands still until the test sets it. It begins at `2026-01-05T09:00:00.000Z`. `ctx.now` and every time that the framework stores come from it.
12. An ID that the framework makes comes from the clock, the number of the workspace, the number of the request in this workspace, and a counter in this request. It is of version 7. So two runs give the same IDs, also when two requests run at once, and what happens in Birch does not change the IDs of Acme.
13. `workspace()` makes a new workspace, in the same way as the app does. Each test takes its own, and none is emptied.
14. `member({ roles })` gives a client of a new member with these roles. A role that the app does not have gives `test.unknown_role`. `system` is a client with the role `test.all`, which only this kit has: it may do everything that a role can allow, and each restriction holds for it.
15. `run(action, input)` of a client is one request (RFC 23). It gives the output. A refusal is thrown as `ActionError` with the code, the message and the fields. `tryRun` gives the answer of RFC 23 instead.
16. A client also has `get`, `find` and `totals` once their RFC is built. Each is a way of rule 40.

### Nothing goes out

17. Before the code of the app is loaded, the kit closes the ways to the network: connections and datagrams of `node:net`, `node:dgram` and all that rests on them, such as `fetch`, and looking up a name. Only the address of the setup stays open.
18. Whoever tries gets an error with the code `test.outside_call`. It names no address. In the tests of this RFC, the report names the plugin when the place of the error shows it.
19. Both tests also start their processes with `--permission`, so that the code starts no other program and no worker. That gives `ERR_ACCESS_DENIED`, which counts as a try of rule 18.
20. This stops mistakes. Code that wants to get around it can (FND-05).

### Samples

21. `samples.ts` or `samples.js` in the folder of the tests has the samples as its default export: for the name of an action, a function. It gets a new workspace, makes there what the action needs, and gives `input`, and `as` when a certain member has to ask. Without `as`, `system` asks.
22. A plugin can bring samples for its own actions: `samples` in its manifest is a path as in RFC 9 rule 22. One of the app for the same action wins.
23. A name that no action has, or another value than a function, gives `test.invalid_samples`.
24. An action without a sample gets an input that is made from its definition: a valid value for each setting that is required, and for an ID a new record of that collection. For a record, each required relation gets a new record too. If that goes round in a circle, there is no input.
25. An action was **tried** when it succeeded with its input once, in the workspace for which the input was made. Otherwise the report names it, with the code of its answer or "no input".

### The conformance test

26. `checkConformance` runs three parts on every setup: the author's tests, the rare values, and two at once. In a setup, one process runs after another. Setups run at the same time.
27. **The author's tests** are the files that end in `.test.ts` or `.test.js` in the given folder, without `node_modules`. Each runs in a process of its own with a time limit of 60 seconds. A test that fails on a setup gives `conformance.test_failed`, which names the test and the setups.
28. Each call of a client is written down: the file, the name of the test, the number of the call in this test, what was sent and what came. At the end of a file, so is what each of its workspaces holds: every row of the collections, of the links and of the history. An error is an answer: its code, fields and message.
29. What was written down on one setup is compared with every other, by file, test and number. The first difference in a test gives `conformance.different`, and the rest of this test is not compared: it only follows from the first.
30. Before comparing, each ID that did not come from rule 12 gets the number of its first appearance, as `<id 1>`. A value of a field of the type `number` counts by its order in the workspace, because a repeated transaction leaves gaps. The versions of the servers, and the time that something took, are never written down.
31. If a call differs, that test runs once more on each setup, in a new database. If a setup then disagrees with itself, the call counts as "untested", with the reason "answers differently each time".
32. **The rare values:** for each collection, `system` saves one record for each value in the table below for each field, reads it, and asks for it with each comparison that RFC 21 has for the type. It sorts by the field in both directions, in pages of two, and asks for each total of RFC 27. All go through hooks and rules like every other call. A refusal is an answer.

    | Type                | Values                                                                                                                                                                                                             |
    | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
    | `string`, `text`    | Empty; `a`, `A`, `á`, `a` with a combining accent, `ä`, `z`; `ss`, `ß`; `i`, `I`, `ı`, `İ`; `a` with a space or a tab before or after it; `%`, `_`, `\`, `'`; U+FFFD and U+1F600; one as long as the field permits |
    | Numbers             | 0, 1, -1, the smallest and largest that the field permits, and for those with a fraction one with all digits                                                                                                       |
    | `date`, `datetime`  | The first and last that the type permits, 29 February, with and without milliseconds                                                                                                                               |
    | `boolean`, `enum`   | Each value, at most 20 options                                                                                                                                                                                     |
    | `state`             | The first state. The others are reached by the samples of the transitions                                                                                                                                          |
    | Relations           | None, one, and for a field with several: two, in both orders                                                                                                                                                       |
    | Every other type    | The first and last value that RFC 14 rule 45 permits, or the longest                                                                                                                                               |
    | Each optional field | Also no value                                                                                                                                                                                                      |
    | Each field          | Three records with the same value                                                                                                                                                                                  |

33. **Two at once:** for each action that writes, its input is made in a new workspace, and two requests with it start together, 10 times. The same is done one after the other, in both orders. The answers and what is stored must be those of one of the two orders. A request that ends with `system.busy` counts as one that never ran.
34. A call without an answer after 10 seconds gives `conformance.no_answer`, and its process is ended with SIGKILL, as in RFC 12 rule 26. So does a process that ends by itself. The next process goes on with what is left.
35. The result is **failed** with any of `conformance.different`, `conformance.test_failed`, `conformance.no_answer`, `conformance.not_empty`, `test.outside_call` or a problem of rule 7. Otherwise it is **untested** when one of the two databases was not tried, or an action was not. Otherwise it is **passed**. That Galera was not tried is only said.
36. A plugin that cannot run on one of the two says so with `databases` in its manifest, such as `["postgres"]`. Then an app with it that uses the other gets `plugin.unsupported_database` from `prepareApp`. The conformance test passes over the setups that a plugin of the app does not support, and the report names them with the plugin. If none is left, the result is untested.

### The leak test

37. `checkLeaks` makes two databases on one setup. Both have the workspaces Acme and Birch and the same global records. In the **full** one, Birch has three records of each collection, and each action was tried there once. In the **empty** one, Birch has nothing.
38. Every request of Acme is made in both, with the same input. One that holds IDs of Birch is made from the full one. The answers must be the same. If not, Acme can tell what Birch has: `leak.found`. So a title, a number of tickets, a text of an error and a `data.conflict` are all found in the same way, and nobody has to know in advance what a leak looks like.
39. After each request, what Birch holds and the global records must be as before, in both databases. Otherwise it is `leak.found` too.
40. The requests are, for each **way** to a record:

    | Way                                 | Requests                                                                                                                                                                                           |
    | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | An action                           | With its input made in Acme. Then once for each ID in this input, with the ID that Birch has in its place. Then with the whole input of Birch. For creating, also with the ID of a record of Birch |
    | `get`, from RFC 24                  | For each collection a record of Acme, one of Birch, and an ID that nobody has                                                                                                                      |
    | `find` and `totals`, with their RFC | For each collection all; for each relation those that point to a record of Birch; for each total the total                                                                                         |
    | History, with its RFC               | For a record of Acme, of Birch, and for a person                                                                                                                                                   |

    Events, files and search come with their RFC. An RFC that adds a way to a record adds a row here. A test compares the ways of this table with what `openApp` offers.
41. Everything is done twice: Acme against Birch, and with the names exchanged.
42. In each round, the requests are made by `system`, and then again by a member with all roles of the app. An action whose sample has `as` is also made by that member.
43. An action that was not tried (rule 25) gives `leak.untested`, and the result is **failed**: nothing is left out in silence. So does an action that answers differently each time (rule 31), and one of rule 34.
44. The report says how many collections, relations, actions and requests were tried, and names for each leak the way, the action or collection, its owner, and what was sent. It shows no value of Birch, only that the answers differ and at which place.
45. The leak test runs for shared workspaces. The RFC on isolated workspaces adds a run for those and for both together.

### Reports

46. A report holds no time and no random name. Its entries are sorted by file, test and number, then by owner and name. So two runs of the same app on the same setups give the same report.
47. Text of a plugin is shown as in RFC 12 rule 38. The password of a setup and every secret of the settings are replaced by `[secret]`, also in what was sent and answered.
48. A result is known only when a report was given. A run that was stopped gives none. Whatever starts a run ends with 0 for "passed" only.

### Each release

49. A release of the framework needs "passed" from `checkConformance` and `checkLeaks` for the example app, on the oldest and newest supported version of both databases and on a cluster of three. "Untested" is not enough, and there the cluster counts.
50. `comparedThings` is the list of what is compared. The documentation of a release has it, with the setups. For each entry, a test puts one mistake into one setup, and the run has to fail and name this entry:

    | Entry              | The mistake                                        |
    | ------------------ | -------------------------------------------------- |
    | Values             | One type is read back in another form              |
    | Comparisons        | Texts are compared without regard to capitals      |
    | Sorting            | Texts are sorted by a language                     |
    | Pages              | Records with equal values have no second order     |
    | Totals             | A sum is worked out with `double`                  |
    | Unique values      | A space at the end does not count                  |
    | Errors             | Another code for a value that is there already     |
    | What is stored     | One column of the history stays empty              |
    | Two at once        | A change is written without looking at the version |
    | The author's tests | One test fails on one setup                        |

### Where it lives

51. All of this is in `testing`, but for `openApp`, which is in `runtime`. `testing` may import `runtime` and everything that `runtime` may import.
52. Nothing of an app that runs may import `testing`.

## Tables and types

`sys_test` has the one column `made_at`, a time, and one row.

In `testing`:

```ts
export interface TestSetup {
  readonly engine: "postgres" | "mariadb";
  readonly host: string;
  readonly port?: number;
  readonly database: string; // empty, rule 3
  readonly user: string; // may create databases
  readonly password: string;
  readonly ca?: string; // the certificate as text. Without it, no encryption, and only for this computer
}
export type TestSetups = readonly TestSetup[]; // the file of rule 1

export interface TestApp {
  readonly clock: { set(time: string): void; readonly now: string };
  workspace(): Promise<TestWorkspace>;
  close(): Promise<void>; // also at the end of the process
}
export interface TestWorkspace {
  readonly id: string;
  readonly system: TestClient;
  member(options: { readonly roles: readonly string[] }): Promise<TestClient>;
}
export interface TestClient {
  readonly member?: string; // absent for `system`
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  tryRun(action: string, input: unknown): Promise<ActionAnswer>; // RFC 23
}
export class ActionError extends Error {
  readonly code: string;
  readonly fields?: readonly string[];
}
export type Sample = (workspace: TestWorkspace) => Promise<{ readonly input: unknown; readonly as?: TestClient }>;
export function defineSamples(samples: Readonly<Record<string, Sample>>): Readonly<Record<string, Sample>>;
export function testApp(folder: string): Promise<TestApp>;

export type TestCode =
  | "conformance.different"
  | "conformance.test_failed"
  | "conformance.no_answer"
  | "conformance.not_empty"
  | "leak.found"
  | "leak.untested"
  | "test.no_setup"
  | "test.unknown_role"
  | "test.invalid_samples"
  | "test.outside_call";
export interface TestProblem {
  readonly code: TestCode;
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export interface TestReport {
  readonly result: "passed" | "failed" | "untested"; // RFC 12
  readonly setups: readonly { readonly name: string; readonly version?: string; readonly tried: boolean; readonly why?: string }[];
  readonly tried: { readonly collections: number; readonly relations: number; readonly actions: number; readonly requests: number };
  readonly untested: readonly { readonly owner: string; readonly name: string; readonly why: string }[];
  readonly problems: readonly (TestProblem | AppProblem)[]; // RFC 20
}
export function checkConformance(folder: string, options?: { readonly tests?: string }): Promise<TestReport>;
export function checkLeaks(folder: string, options?: { readonly tests?: string }): Promise<TestReport>;
export function showTestReport(report: TestReport): string;
export const comparedThings: readonly string[];
```

`tests` is the folder with the tests and samples, by default `tests/` in the folder of the app.

In `runtime`:

```ts
export interface OpenOptions {
  readonly database: Omit<DatabaseOptions, "keyOf" | "max">;
  readonly now?: () => Date;
  readonly newIds?: () => () => string; // called once for each request
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>; // RFC 23
}
export interface OpenApp {
  readonly runner: Runner; // RFC 23. Each later way is one more entry
  close(): Promise<void>;
}
export function openApp(app: PreparedApp, options: OpenOptions): Promise<OpenApp>;
```

`prepareApp` gets a third argument, `{ roles }`: more roles in the form of a file of `access/`. Only `testing` gives it, for `test.all`.

## Errors

| Code                          | When         | What the caller can do                                                   |
| ----------------------------- | ------------ | ------------------------------------------------------------------------ |
| `conformance.different`       | Rule 29, 33  | Make the answer the same, or name the databases that the plugin supports |
| `conformance.test_failed`     | Rule 27      | Correct the plugin or the test                                           |
| `conformance.no_answer`       | Rule 34      | Find out what the action waits for, or what ends the process             |
| `conformance.not_empty`       | Rule 3       | Name an empty database                                                   |
| `leak.found`                  | Rules 38, 39 | Ask only for records of the own workspace                                |
| `leak.untested`               | Rule 43      | Give a sample for the action                                             |
| `test.no_setup`               | Rule 6       | Write the file and name it in `APP_TEST_SETUPS_FILE`                     |
| `test.unknown_role`           | Rule 14      | Name a role of the app                                                   |
| `test.invalid_samples`        | Rule 23      | Correct the named entry                                                  |
| `test.outside_call`           | Rules 18, 19 | Put a plugin in its place that gives the answer without a network        |
| `plugin.unsupported_database` | Rule 36      | Use the other database, or another plugin                                |

## Security and tenancy

- **A database in use:** rules 3 to 5. Both the empty database and the name with the table have to fit before anything is written or removed.
- **`test.all`** exists only in an app that `testApp` prepared. `runApp` gives no roles to `prepareApp`, and rule 52 keeps the kit out of a running app.
- **What the leak test does not see:** how long an answer takes, SQL that a plugin runs under a condition that no sample meets, and what goes to a log.
- **Repeat, retry, two at once:** two runs share no database. A killed run leaves databases that the next run after 24 hours removes.
- **Passwords** of the setups stand in a file outside the repository, like that of RFC 10 rule 12.

## What we did not choose, and why

- **To look for marks of Birch in the answers of Acme.** It finds a title, but not a number, an order or an error that differs. Two databases cost twice the time and find all of them.
- **To undo each test with a transaction.** Then nothing that happens after a commit would run, and no transaction could be repeated.
- **To start the servers from the kit.** It would need a program for containers on each computer, and a server that is there already could not be used.
- **To compare without a fixed clock and fixed IDs,** by leaving times and IDs out. Then an order that rests on them could never be compared.
- **To take away only the network with `--permission`.** Node.js 26 can only permit all of it or none, and the database needs it.

## How to test it

| Rules    | Cases                                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | A database with one table, one view: nothing written. A run that was killed, looked at after 23 and after 25 hours. A database called `test_…` without `sys_test` stays      |
| 7 to 16  | The example. An app with and without `migrations/`. Two requests at once, twice: the same IDs. A restriction that also stops `system`                                        |
| 17 to 20 | `net`, `tls`, `http`, `http2`, `fetch`, `WebSocket`, a datagram, `dns.lookup`, `resolve4`, another program and a worker: refused each. The database: reached                 |
| 21 to 25 | An action without a sample that succeeds, and one that needs one. Two collections that require each other                                                                    |
| 26 to 36 | The ten mistakes of rule 50. An action with a random answer: untested. One that ends the process: failed, and the next one is tried. A plugin for PostgreSQL only. One setup |
| 37 to 45 | One plugin for each leak: a title, a count over all workspaces, an ID that is refused differently, a ticket of Birch closed without an answer, a global record changed       |
| 46 to 48 | Two runs, compared as text. A password and a secret in an answer                                                                                                             |

Tried on Node.js 26.15.1: a guard on `Socket.prototype.connect` and on the datagrams stops `net`, `tls`, `http`, `http2`, `fetch` and `WebSocket`, and lets the one address through. Names need a guard of their own, before the first import. `--permission` stops other programs and workers.

## Changes to other RFCs

- **RFC 8 and 9:** the manifest may have `samples` and `databases` (rules 22 and 36).
- **RFC 12, rule 41:** `testing` may import what rule 51 says.
- **RFC 20:** `prepareApp` has a third argument, and gives `plugin.unsupported_database`. `runApp` uses `openApp`.

## Left out

- `settle()` for jobs and timers, and recorders for mail and calls: with the RFC on jobs.
- Commands for these tests: with the command line.
- Records in large numbers, and measuring speed (S-047).
- A cluster in our own CI, which rule 49 needs.

## Changes

None.
