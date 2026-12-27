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

error conformance.different: the author's tests
  overdue.list gives different answers.
  Test: overdue.test.ts, "a rental is late on the day after", call 2
  Sent: {}
  postgres 16.15: { "rentals": ["019b8d62-7a80-7001-8001-000000000001"] }
  mariadb 11.8.10: { "rentals": [] }
  Where: overdue: actions["overdue.list"]
  Fix: compare the texts in the same way on both, or say which database the plugin supports.
```

## Rules

### Setups

1. A **setup** is a database server that tests may use. The file that `APP_TEST_SETUPS_FILE` names lists them, as JSON of the form `TestSetup` below. The kit starts no server. If the variable is not set, or empty, the list is `.env.tests.json` in the folder that `testApp`, `checkConformance` or `checkLeaks` is given, if that file is there. `create` makes it (RFC 26 rule 46). The variable always wins. A process that the kit starts gets the path in the variable. Everything else counts for this file too: the database has to be empty, and a server without `ca` has to be on this computer.
2. The server itself says what it is: `postgres` or `mariadb` with its version, or `galera` when it is a MariaDB whose cluster has at least three members. A server of another kind than its `engine`, or of a version that RFC 16 refuses, gives the code of RFC 16.
3. The database that a setup names has to be empty: without a table, a view or a routine. Otherwise the run gives `conformance.not_empty`, and nothing was written. So nobody points it at a database that is in use by mistake.
4. The kit makes its own databases beside that one. Their names are `check_` and 16 random hexadecimal digits. In a process that the kit starts for a file with tests, the first 8 are those of `APP_TEST_RUN`, which the kit makes anew for each such process. Not `test_`: some MariaDB servers give every account all rights on such names. The first table in each is `sys_test`, with the time at which it was made, by the clock of the server and not by that of rule 11. Everything else happens in these databases only.
5. A run removes its databases at its end. If a process with tests is killed, the kit removes those with its 8 digits at once. Before it begins, it also removes those with such a name whose `sys_test` is older than 24 hours. One without that table is never touched. `database` does this with four functions of its own, because nothing else may use a driver (RFC 16 rule 36): `makeTestDatabase`, `removeOldTestDatabases`, `removeTestDatabasesOf` and `isEmptyDatabase`. The only name that they take from outside is that of the setup. They make and remove nothing without a name of rule 4.

   `makeTestDatabase(options, tables = [])` always makes the name itself, and gives `{ name, remove() }`, and `send(statement)` for what no code of an app may do, such as making a migration older. `remove` takes no name, and also ends connections that a failed test left open. With `tables`, it makes these too. That is for tests of our own packages: the kit makes them as in rule 8. If one cannot be made, the database is removed and the error thrown. On PostgreSQL it is made as in RFC 35 rule 22.
6. Without a setup, `testApp` throws `test.no_setup`, and both tests of this RFC give "untested" with that code.

### An app under test

7. `testApp(folder)` prepares the app of that folder with `prepareApp` (RFC 20). `core` gets its database from the setup, whatever the settings say. Problems are thrown as one error, which shows them as `runApp` would.
8. If the app has `migrations/`, its database is made by them (RFC 19). Otherwise one migration is made from the model, in an empty folder outside the app, and run. So the app of a plugin needs none.
9. One call of `testApp` is one database. It uses the setup whose place in the list is in `APP_TEST_SETUP`, and otherwise the first. The first place is 1.
10. `openApp` in `runtime` puts the parts of an app together, for `runApp` and for this kit. The kit gives it a database, a clock, a source of IDs, and who the members are. There is no other difference to a running app: access rules, hooks, transactions and history are the real ones.
11. The clock stands still until the test sets it. It begins at `2026-01-05T09:00:00.000Z`. `ctx.now` and every time that the framework stores for the app come from it, and jobs are due by it (RFC 43 rule 52). Tokens end by the clock of the database.
12. An ID that the framework makes comes from the clock, the number of the workspace, the number of the request in this workspace, and a counter in this request. It is of version 7. So two runs give the same IDs, also when two requests run at once, and what happens in Birch does not change the IDs of Acme. The number of a request is given when it is called, not when it ends. A workspace has the next number, unless the kit gives it one. It has a place of its own in the ID, and the ID of the workspace comes from it too.
13. `workspace()` makes a new workspace. Until RFC 35 is built, that is a new ID and nothing else. After it, it is made with `create` of `control-plane`, as in the app. Each test takes its own, and none is emptied.
14. `member({ roles, name? })` gives a client of a new member with these roles, and with this name if there is one (RFC 50). `addMember` of `openApp` writes the row in `sys_member` and those of the roles (RFC 38 rule 26). A role that the app does not have gives `test.unknown_role`. `system` is a client with the role `test.all`, which only this kit has: it may do everything that a role can allow, and each restriction holds for it.
15. `run(action, input)` of a client is one request (RFC 23). It gives the output. A refusal is thrown as `ActionError` with the code, the message and the fields. `tryRun` gives the answer of RFC 23 instead.
16. A client also has `find`, which takes a question of RFC 27 and gives all that fit, or a page if there is a `limit`, and `get`, which gives one record or throws `data.not_found`. Both see what this client may see, and a refusal is thrown as an `ActionError`, as in rule 15. `totals` follows in the same form. Each is a way of rule 40.

### Nothing goes out

17. Before the code of the app is loaded, the kit closes the ways to the network: connections and datagrams of `node:net`, `node:dgram` and all that rests on them, such as `fetch`, and looking up a name. A function for that which was imported by its name before stays open, but the connection after it is refused. Only the address of the setup stays open.
18. Whoever tries gets an error with the code `test.outside_call`. It names no address. In the tests of this RFC, the report names the plugin when the place of the error shows it.
19. Both tests also start their processes with `--permission`, so that the code starts no other program and no worker. That gives `ERR_ACCESS_DENIED` with `ChildProcess` or `WorkerThreads`, which counts as a try of rule 18. The network stays allowed with `--allow-net`, because the database needs it, and rule 17 alone closes it. Files and native add-ons stay allowed too, with `--allow-fs-read=*`, `--allow-fs-write=*` and `--allow-addons`, because a plugin may need them.
20. This stops mistakes. Code that wants to get around it can (FND-05).

### Samples

21. `samples.ts` or `samples.js` in the folder of the tests has the samples as its default export: for the name of an action, a function. It gets a new workspace, makes there what the action needs, and gives `input`, and `as` when a certain member has to ask. Without `as`, `system` asks.
22. A plugin can bring samples for its own actions: `samples` in its manifest is a path as in RFC 9 rule 22. One of the app for the same action wins.
23. A name that no action has, or another value than a function, gives `test.invalid_samples`.
24. An action without a sample gets an input that is made from its definition: a valid value for each setting, for an ID a new record of that collection, and for a version that of the new record. If that is refused, it gets one more with only the settings that are required. The `update` of a collection does not, because an ID alone changes nothing and would count as tried. It is named with the code of its first refusal. In a record made this way, every field has a value, also one that is not required, and no number is 0. If required relations go round in a circle, there is no input.
25. An action was **tried** when it succeeded with its input once, in the workspace for which the input was made. One with the risk `forbidden` was tried when it was refused for that. One that gives `action.unknown` is not offered, and is not counted. Every other one is named in the report, with the code of its answer or "no input".

### The conformance test

26. `checkConformance` runs three parts on every setup: the author's tests, the rare values, and two at once. In a setup, one process runs after another. Setups run at the same time.
27. **The author's tests** are the files that end in `.test.ts` or `.test.js` in the given folder, without `node_modules`. Each runs in a process of its own with a time limit of 60 seconds. A test that fails on a setup gives `conformance.test_failed`, which names the test and the setups.
28. Each call of a client is written down: the file, the name of the test, the number of the call in this test, what was sent and what came. At the end of a test, so is what each of its workspaces holds: every row of the collections, of the links and of the history. An error is an answer: its code, fields and message. If a test had two calls under way at the same moment, nothing of it is written down: who wins may differ, and what has to hold is what the test itself says. The same holds for every later test that uses a workspace of such a test: its rows and also an answer there can show who won. A call outside a test is not written down, and what is in the trash is not compared. Of a test that failed on one setup, only the answers are compared. **Nothing of this is left out in silence:** the report says how many tests were not compared, or only in part. This does not change the result.
29. What was written down on one setup is compared with every other, by file, test and number. The first difference in a test gives `conformance.different`, and the rest of this test is not compared: it only follows from the first.
30. Before comparing, each ID that did not come from rule 12 gets the number of its first appearance, as `<id 1>`. A value of a field of the type `number` counts by its order in the workspace, because a repeated transaction leaves gaps. The salt of a value in the history is left out, because it is random. The hash beside it counts as right when it fits the salt and the values of its own row (RFC 24 rule 37), and otherwise as wrong. The same is left out in the comparison of rule 33 and in the leak test. The versions of the servers, and the time that something took, are never written down.

    **Two texts that the framework makes at random** count by their first appearance too, in what came and in what was sent, also inside an address:
    - **The mark of a page,** as `<mark 1>`. The key for marks that the kit makes has a name of its own, and that name stands before each mark (RFC 27). So a mark is known wherever it stands, and no text of the author is taken for one, also not under `next`.
    - **The secret of a token,** as `<secret 1>`. It is known by its form alone (RFC 39 rule 1), which nothing else has.

    Nothing else is taken out by a guess. What an app makes at random by itself is "untested" by rule 31.
31. What differed is made again twice on each setup, from its beginning and in new databases: the whole file of the test, because the number of a workspace is a part of each ID, the rare values of the field, or the action of rule 33. If a setup then disagrees with itself, it counts as "untested", with the reason "answers differently each time".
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

33. **Two at once:** for each action that writes, but those of the author `core`, which the framework tests itself, two requests A and B with the same input start together in a new workspace, 10 times. In other new workspaces, A runs before B, and B before A. A and B keep their number of rule 12 in all of them. The workspaces have different numbers, so before comparing, that number is made the same in each ID, also inside a text. Then the IDs are the same whoever comes first. Each order runs in two workspaces, and a value that differs between those two, such as a hash of an ID, is not compared. The answers and what is stored must be those of one of the two orders. If one of them ends with `system.busy`, they must be those of the other one alone. Which of them it was is not compared between setups.
34. A call without an answer after 10 seconds gives `conformance.no_answer`, and its process is ended with SIGKILL, as in RFC 12 rule 26. So does a process that ends by itself. All else is still tried: the file of the tests runs again without the tests that this happened in, and what it writes down then is what counts. The other parts go on in a new process: the rare values with the next field, and rule 33 with the next action. What had no answer on one setup is not compared with the others.
    - **The rare values of one field have 60 seconds.** After them it is as if a call had no answer. A single call among them has no limit of its own. The report names the collection, the field and the setup, and nothing of this field is compared. A collection has no limit of its own, because one with thirty fields asks thirty times as much as one with a single field.
    - **Each field has a workspace of its own, and its number in rule 12 does not depend on what ended before it.** Otherwise all IDs after a field that was too slow on one setup would differ from those of the others.
35. The result is **failed** with any problem of the report, but for those that only say "untested". Otherwise it is **untested** when a database was not tried that all plugins of the app support, or an action was not. Otherwise it is **passed**. That Galera was not tried is only said.
36. A plugin that cannot run on one of the two says so with `databases` in its manifest, such as `["postgres"]`. Then an app with it that uses the other gets `plugin.unsupported_database` from `prepareApp`. The conformance test passes over the setups that a plugin of the app does not support, the report names them with the plugin, and the result counts for the others alone. If none is left, the result is untested.

### The leak test

37. `checkLeaks` makes two databases on one setup, with the same global records. In the **full** one are the workspaces Acme and Birch. Birch has three records of each collection, made as in rule 24 with other values than those of Acme, and each action was tried there once. In the **empty** one, Birch is not there at all. Acme has the number 1 and Birch the number 2 of rule 12, whichever is made first, so Acme gets the same IDs in both. Each database has a process of its own. In that of the full one, the requests of Birch run first. So what a plugin keeps in memory is found too.
38. Every request of Acme is made in both, with the same input. One that holds something of Birch is made from the full one. The answers must be the same, compared as they are: rule 30 does not hold here, because a number that rises with the records of Birch is a leak. If they differ, Acme can tell what Birch has: `leak.found`. So a title, a number of tickets, a text of an error and a `data.conflict` are all found in the same way, and nobody has to know in advance what a leak looks like. What differed is made again as in rule 31, with two databases of each kind.
39. After each request, every row of Birch in every table with a `workspace_id`, and the global records, must be as before. Otherwise it is `leak.found` too.
40. The requests are, for each **way** to a record:

    | Way                                 | Requests                                                                                                                                                                                                                                                                                        |
    | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | An action                           | With an input made in Acme. Then once for each setting that takes an ID, also one that the input leaves out, with an ID that Birch has for it. Then once for each text, with the text of Birch's input. Then with the whole input of Birch. For creating, also with the ID of a record of Birch |
    | `get`, from RFC 24                  | For each collection a record of Acme, one of Birch, and an ID that nobody has                                                                                                                                                                                                                   |
    | `find` and `totals`, with their RFC | For each collection all; for each relation those that point to a record of Birch; for each total the total                                                                                                                                                                                      |
    | History, with its RFC               | For a record of Acme, of Birch, and for a person                                                                                                                                                                                                                                                |

    Each of these requests has an input that was made for it alone and that nobody used before, in Acme and in Birch. Otherwise the second one only hears that the ticket is closed already.

    Events, files and search come with their RFC. An RFC that adds a way to a record adds a row here. A test compares the ways of this table with what `openApp` offers.
41. Everything is done twice: Acme against Birch, and with the names exchanged.
42. In each round, the requests are made by `system`, and then again by a member with all roles of the app. An action whose sample has `as` is also made by that member.
43. An action that was not tried (rule 25), one that answers differently each time, and one without an answer (rule 34) give `leak.untested`. The result is **failed** with any problem, also with this one: nothing is left out in silence. Otherwise it is **passed**. Without a setup it is **untested**.
44. The report says how many collections, relations, actions and requests were tried, and names for each leak the way, the action or collection, its owner, and what was sent. It shows no value of Birch, only that the answers differ and at which place. The place names a field, or a position in a list, only if both answers have it, and otherwise what holds it. For rule 39 it is the table and the field, without ID and value. Where a value of a workspace stands in what was sent, the report has `[of Birch]` or `[of Acme]`.
45. The leak test runs for shared workspaces. The RFC on isolated workspaces adds a run for those and for both together.

### Reports

46. A report holds no time and no random name. It begins with the test that it is for. Behind the setups, that of the leak test has one line with the numbers of rule 44: `1 collection, 2 relations, 7 actions and 120 requests tried`. That of the conformance test has a line for each action that was not tried: `untested overdue.remind of overdue: no input`. In the leak test, such an action is shown once, as `leak.untested`. A setup that could not be used is shown as `not tried: <why>`. Its entries are sorted by file, test and number, then by owner and name. So two runs of the same app on the same setups give the same report.
47. Text of a plugin is shown as in RFC 12 rule 38. The password of a setup and every secret of the settings are replaced by `[secret]`, also in what was sent and answered.
48. A result is known only when a report was given. A run that was stopped gives none. Whatever starts a run ends with 0 for "passed" only.

### Each release

49. A release of the framework needs "passed" from `checkConformance` and `checkLeaks` for the example app, on the oldest and newest supported version of both databases and on a cluster of three. "Untested" is not enough, and there the cluster counts.
50. `comparedThings` is the list of what is compared. The documentation of a release has it, with the setups. A `conformance.different` names its entry. For the rare values that is the entry of the call that differs, and for a refusal "Errors", also if all setups refuse and only their codes differ. If only some setups refuse to save a value in a unique field, it is "Unique values". A list with the same values in another order of records is "Pages", also if all of it fits on one page, and any other difference in a list is "Sorting". For rows it is "What is stored". For each entry, a test puts one mistake into one setup, and the run has to fail and name this entry:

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

### Calls to an address

```ts
test("nobody sees the projects of another company", async () => {
  const [acme, birch] = [await app.workspace(), await app.workspace()];
  const [ana, eve] = [await acme.member({ roles: ["accountant"] }), await birch.member({ roles: ["accountant"] })];
  const { id } = await ana.run("project.create", { name: "Harbor" });
  assert.equal((await ana.get(`/projects/${id}/summary`)).status, 200);
  assert.equal((await eve.get(`/projects/${id}/summary`)).status, 404);
  assert.equal((await acme.stranger.get(`/projects/${id}/summary`)).status, 401);
});
```

53. A member has `get`, `query`, `post`, `put`, `patch` and `delete` with an address, and so has `stranger` of a workspace, who is not signed in. The address begins with `/` and can have a query. Anything else is a `TypeError`. That tells `get` with an address from `get` of rule 16, because no collection has such a name. `system` has none of them: it is no person, and a route asks who is there.
54. **The way in is that of a running app,** from the first check of the request to the answer: the function behind `fetch` of `createApp` (RFC 58), without a port. So routes, the rules around them, limits, validation and the addresses of plugins are the real ones. The `start` of a plugin does not run, as for `run`.
55. **Only one answer is the kit's: which user a sign-in belongs to.** `member` gives each member a user of their own. For each user, `openApp` makes a sign-in of 32 random bytes, keeps it in memory, and sends it as `Authorization: Bearer`. It always counts as just made, so a member of a test has the fresh proof of [RFC 66](./0066-inviting-people.md) rule 1, also with `run`. Whether this user is a member, in which company and with which rights, the app then finds out as always. So a member who was removed is refused as in a running app.
56. **Nobody can choose the caller in a running app.** The table of these sign-ins is made in `openApp` alone. `createApp`, `runApp` and the settings have no way to give one, no request can add to it, and the app does not look at a header, a setting or an environment variable to learn that it is a test. There, a request with such a sign-in is one with an unknown token: `auth.required`.
57. A header `Authorization` or `Cookie` in a call of a member is a `TypeError`, so nobody wonders which of the two counted. A `stranger` may send both, and they are looked at as in a running app.
58. **Each workspace of a test is the one company of the app.** It is given beside the request, as the app has it from its database, and never in it. Requests are counted for each workspace by itself, so one test uses up no limit of another. The address says no company, and links in an answer have the form that they have in an app with one. The host is that of `core.publicUrl`, and without it `localhost`. Singletons are made once for the whole test app, and stand-ins hold for routes too.
59. The clock and the IDs of rules 11 and 12 hold for routes, also for the time in a signed message. So do limits on requests: at a clock that stands still, a place becomes free only once the test sets the clock forward, and two runs give the same answers. Setting it back frees none. Only how long a request may take, and wait, goes by real time.
60. The app answers as in production: to a stranger too, without the link of development (RFC 31), and with errors that say no more than there. What went wrong inside is written to standard error, as for an action.
61. `body` is a text or bytes, which are sent as they are, so a test can sign them, or any other value, which is sent as JSON with its `Content-Type`. `from` is the address of the sender, by default `192.0.2.1`, for what is counted for each sender.
62. The answer is the `Response` that `fetch` of `createApp` gives. A refusal is an answer too, and is not thrown. `close` cuts one that nobody has read to its end.
63. **The secret of a signed route is made by the kit,** as `whsec_` and 32 random bytes in base64, which fits every scheme. Nobody asks for the real one, so tests run where it is missing. The same reference gives the same secret. With `signed: true`, a `stranger` sends a message that is signed for the route at this address, with the time of rule 11. What the scheme needs beside it, such as an ID, is made too, unless `headers` have it. An address without a signed route is a `TypeError`. `prepareApp` takes this as it takes stand-ins, from `testing` alone. The secret of a signed route that a plugin brings is a setting of this plugin. A test gives it as every other setting, and the message is signed with that one.
64. **A call ends when the test has the `Response`,** also for "two calls under way" in rule 28, and not when somebody has read its body. The conformance test writes down the status and the `Content-Type` of each. Beside them stands the body, if the app had it whole: then the answer has a `Content-Length`, which no route can set itself. An answer that never has a body, as with 204, 304 or `HEAD`, counts as whole and empty. The kit takes a copy before the test gets the answer, so it does not matter whether the test reads it. It is compared as JSON if it is JSON, and without the number of the request in an error. Of an answer in pieces, such as a stream or a `Response` from elsewhere, only "in pieces" is written down. The test gets it at once, and the kit reads nothing of it: it may have no end. Whoever wants such a body compared looks at it in the test. The leak test does not call addresses yet, because no program can guess what a route needs. Its report says how many routes were not tried, and this does not change the result.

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
  readonly stranger: TestCaller<SignedOptions>;
  member(options: { readonly roles: readonly string[]; readonly name?: string }): Promise<TestMember>;
}
export interface CallOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown; // rule 61. Not for `get`
  readonly from?: string;
}
type SignedOptions = CallOptions & { readonly signed?: true }; // rule 63
type Call<Options = CallOptions> = (address: `/${string}`, options?: Options) => Promise<Response>;
export interface TestCaller<Options = CallOptions> { // rules 53 to 63
  readonly get: (address: `/${string}`, options?: Omit<CallOptions, "body">) => Promise<Response>;
  readonly query: Call<Options>;
  readonly post: Call<Options>;
  readonly put: Call<Options>;
  readonly patch: Call<Options>;
  readonly delete: Call<Options>;
}
export type TestMember = TestClient & TestCaller & { readonly member: string };
export interface TestClient {
  readonly member?: string; // absent for `system`
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  tryRun(action: string, input: unknown): Promise<ActionAnswer>; // RFC 23
  find(question: Question): Promise<Page>; // RFC 27
  get(collection: string, id: string, options?: Pick<Question, "select">): Promise<FoundRecord>;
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
  readonly thing?: string; // rule 50: one of `comparedThings`
}
export interface TestReport {
  readonly test: "conformance" | "leaks";
  readonly result: "passed" | "failed" | "untested"; // RFC 12
  readonly setups: readonly { readonly name: string; readonly version?: string; readonly tried: boolean; readonly why?: string }[];
  readonly tried: { readonly collections: number; readonly relations: number; readonly actions: number; readonly requests: number };
  readonly untested: readonly { readonly owner: string; readonly name: string; readonly why: string }[];
  readonly routesNotTried?: number; // in the test for leaks. Absent: the app has none
  // How many tests of the author were not compared, or only in part. Absent: all were
  readonly testsNotCompared?: readonly { readonly tests: number; readonly inPart?: true; readonly why: string }[];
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
  readonly newIds?: (workspaceId: string) => () => string; // called once for each request: rule 12
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>; // RFC 23
  /** What `makeRunner` reports (RFC 23), with the error as RFC 30 rule 11 shows it: code and places, never its text. */
  readonly report: (entry: Omit<ActionReport, "error"> & { readonly error: ShownError }) => void;
}
export interface OpenApp {
  readonly runner: Runner; // RFC 23. Each later way is one more entry
  addMember(
    workspaceId: string,
    member: { readonly roles: readonly string[]; readonly name?: string },
  ): Promise<string>; // the ID of the member: rule 14
  /** The roles, the time and the zone are worked out here, so no test chooses its own rights. */
  find(request: { readonly workspaceId: string; readonly asker: Asker; readonly question: unknown }): Promise<Page>;
  /** Without `member`, nobody is signed in. Only here can a program say who asks: rules 55 and 56. */
  fetch(
    request: Request,
    by: { readonly workspaceId: string; readonly member?: string; readonly from: string },
  ): Promise<Response>;
  close(): Promise<void>;
}
export function openApp(app: PreparedApp, options: OpenOptions): Promise<OpenApp>;
```

`prepareApp` gets a third argument, `{ testRole: true }`. Only `testing` gives it. `prepareApp` then makes the role `test.all` itself: one grant without a condition for reading each collection and for each action of the catalog. Each names all fields, also those that a plugin added, because a grant without `fields` leaves these out (RFC 22 rule 8). No file of `access/` can have the name, because of its dot. Without the argument, the role is unknown and adds nothing. A `forbidden` action stays forbidden.

## Errors

| Code                          | When         | What the caller can do                                                                                 |
| ----------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| `conformance.different`       | Rule 29, 33  | Make the answer the same, or name the databases that the plugin supports                               |
| `conformance.test_failed`     | Rule 27      | Correct the plugin or the test                                                                         |
| `conformance.no_answer`       | Rule 34      | Find out what the action waits for, or what ends the process                                           |
| `conformance.not_empty`       | Rule 3       | Name an empty database                                                                                 |
| `leak.found`                  | Rules 38, 39 | Ask only for records of the own workspace                                                              |
| `leak.untested`               | Rule 43      | Give a sample for the action                                                                           |
| `test.no_setup`               | Rule 6       | Run `env create` in an app that somebody cloned, or write a list and name it in `APP_TEST_SETUPS_FILE` |
| `test.unknown_role`           | Rule 14      | Name a role of the app                                                                                 |
| `test.invalid_samples`        | Rule 23      | Correct the named entry                                                                                |
| `test.outside_call`           | Rules 18, 19 | Put a plugin in its place that gives the answer without a network                                      |
| `plugin.unsupported_database` | Rule 36      | Use the other database, or another plugin                                                              |

## Security and tenancy

- **A database in use:** rules 3 to 5. Both the empty database and the name with the table have to fit before anything is written or removed.
- **`test.all`** exists only in an app that `testApp` prepared. `runApp` gives no roles to `prepareApp`, and rule 52 keeps the kit out of a running app.
- **Who asks in a test** stands in the memory of `openApp` (rules 55 and 56). Whoever can call `openApp` has the password of the database already, and could run any action for anybody before too. A test sends the same request, with its sign-in, to an app of `createApp` on the same database, and gets `auth.required`.
- **What the leak test does not see:** what a route gives that no action and no question gives, how long an answer takes, SQL that a plugin runs under a condition that no input meets, what goes to a log, what a plugin keeps in a file with a fixed name, and what a plugin mixes up only when Acme and Birch ask at the same moment.
- **Repeat, retry, two at once:** two runs share no database. If a process with tests is killed, the kit removes its databases. If the kit itself is killed, the next run after 24 hours does.
- **Passwords** of the setups stand in a file outside the repository, like that of RFC 10 rule 12.

## What we did not choose, and why

- **To look for marks of Birch in the answers of Acme.** It finds a title, but not a number, an order or an error that differs. Two databases cost twice the time and find all of them.
- **To undo each test with a transaction.** Then nothing that happens after a commit would run, and no transaction could be repeated.
- **To start the servers from the kit.** It would need a program for containers on each computer, and a server that is there already could not be used.
- **To compare without a fixed clock and fixed IDs,** by leaving times and IDs out. Then an order that rests on them could never be compared.
- **To make a real token or a real sign-in for each member of a test.** Then nothing would be the kit's. But a token has rights of its own, which are fewer than those of its member, and it ends by the clock of the database, which a test cannot set. A sign-in needs a password, whose hash is slow on purpose, or a function that signs somebody in without one. Such a function has no place in a running app.
- **A header or a setting that says who asks.** It would be one mistake away from a running app.
- **To take away only the network with `--permission`.** Node.js 26 can only permit all of it or none, and the database needs it.

## How to test it

| Rules    | Cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | A database with one table, one view: nothing written. A run that was killed, looked at after 23 and after 25 hours. A database called `check_…` without `sys_test` stays                                                                                                                                                                                                                                                                                                                                                                  |
| 7 to 16  | The example. An app with and without `migrations/`. Two requests at once, twice: the same IDs. A restriction that also stops `system`. A plugin that writes a file, and one with a native add-on                                                                                                                                                                                                                                                                                                                                          |
| 17 to 20 | `net`, `tls`, `http`, `http2`, `fetch`, `WebSocket`, a datagram, `dns.lookup`, `resolve4`, another program and a worker: refused each. The database: reached                                                                                                                                                                                                                                                                                                                                                                              |
| 21 to 25 | An action without a sample that succeeds, and one that needs one. Two collections that require each other                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 26 to 36 | The ten mistakes of rule 50. An action that answers with a random number: untested. A file with three tests, and the second hangs: the third runs. Two times `rental.create` with a unique name at once: passed. An action that stores a hash of its ID: passed. A test that changes a title, with its history: passed, and with a wrong hash in one row: `conformance.different`. Two at once in an author's test. One that ends the process: failed, and the next one is tried. A plugin for PostgreSQL only. One setup                 |
| 37 to 45 | One plugin for each leak: a title, a count over all workspaces, an ID that is refused differently, also in a setting that is not required, a sum of a field that is not required, a number that counts over all workspaces, a title kept in a variable of the module, the names of all workspaces, a ticket of Birch closed without an answer, a global record changed                                                                                                                                                                    |
| 53 to 64 | The example. The same request to an app of `createApp`: 401. A list in another order on one setup, in a test that looks only at the status: `conformance.different`. An answer without an end: the test has it at once. A member who was removed between two calls. A signed message with a wrong and a right signature, and after `clock.set`. The real secret of the route is not there. A limit that is used up in one workspace and not in the other, and free again after `clock.set`. A stand-in that a route uses. No port is open |
| 46 to 48 | Two runs, compared as text. A password and a secret in an answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Tried on Node.js 26.15.1: a guard on `Socket.prototype.connect` and on the datagrams stops `net`, `tls`, `http`, `http2`, `fetch` and `WebSocket`, and lets the one address through. Names need a guard of their own, before the first import. `--permission` stops other programs and workers. Without `--allow-net`, it also stops the connection to the database.

## Changes to other RFCs

- **RFC 8 and 9:** the manifest may have `samples` and `databases` (rules 22 and 36).
- **RFC 12, rule 41:** `testing` may import what rule 51 says.
- **RFC 16:** `database` has the three functions of rule 5.
- **RFC 23:** `makeRunner` has the options `now` and `newIds`, in the form of `OpenOptions`. Without them it is the clock of the computer, and IDs of version 7 with a random part.
- **RFC 20:** `prepareApp` has a third argument, and gives `plugin.unsupported_database`. `runApp` uses `openApp`.

## Left out

- `settle()` for jobs is RFC 43 rule 52. For timers, and recorders for mail and calls: with their designs.
- Commands for these tests: with the command line.
- Records in large numbers, and measuring speed (S-047).
- A cluster in our own CI, which rule 49 needs.

## Changes

- 2026-12-23, by RFC 50: a member can have a name, in rule 14 and in `addMember` of `openApp`.
- 2026-12-23, `prepareApp` makes `test.all` itself. The kit cannot list the rights before it has the catalog, and a role from a file cannot have a dot in its name.
- 2026-12-23, rule 5: the form of `makeTestDatabase`.
- 2026-12-23, rule 13: the design of workspaces is RFC 35.
- 2026-12-23, rules 14 and 33: roles are saved with the member, and the framework tests its own actions itself (RFC 38).
- 2026-12-23, `OpenOptions` has `report`. Without it, nobody would learn why an action failed.
- 2026-12-24, rules 4 and 5: databases of a killed process go at once.
- 2026-12-24, rules 9, 16, 17 and 24: where counting begins, reading in a test, what stays open of looking up a name, and the input for a version and for `update`.
- 2026-12-24, rules 44 and 46: what a report says, and in which form.
- 2026-12-25, rules 53 to 64: a member of a test calls an address, over the way in of a running app.
- 2026-12-25, rules 63 and 64: the secret of a route of a plugin, and an answer without a body.
- 2026-12-26, rules 28, 30 and 31: marks of pages and secrets of tokens, what is not compared, and that a whole file runs again.
- 2026-12-26, rules 1 and 28: the list of a new app is found by itself, and a later test with a workspace of two calls at once does not count.
- 2026-12-26, rule 34: the time of the rare values counts for each field, and after one without an answer the next field is tried. By counting, a text field asks about 350 times, so one limit for a collection would be too short for a large one or too long for a small one.
- 2026-12-26, rules 31, 34 and 50, and the type of the report: as building the rare values showed. Only the field is made again, a single call has no limit beside that of the field, and which entry a refusal and another order belong to.
- 2026-12-26, by RFC 43 rule 52, rule 11: jobs are due by the clock of the test, and tokens end by that of the database.
- 2026-12-26, by RFC 66, rule 55: a member of a test has always just signed in, so a test can give roles and make tokens.
- 2026-12-26, rule 5: `send` of a test database.
- 2026-12-26, by RFC 27 rule 46, rule 16: without `limit`, `find` gives everything. A test that saw only 25 could be green for the wrong reason.
