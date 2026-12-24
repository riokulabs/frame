# testing

Opens an app for a test, in a database of its own. It also holds the shape of a report on a provider, which nothing fills yet.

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
- `system` may do everything that a role can allow. A restriction stops it too.
- `member({ roles: ["agent"] })` makes a member with these roles of the app and gives a client that asks as this one. `name` is
  optional, and `owner` works in every app. Any other role gives `test.unknown_role`, and then there is no member.
- `run` gives the output, or throws an `ActionError` with the code. `tryRun` gives the answer, and does not throw for a refusal.
- The database is removed when the tests of the file are over. A script without tests has to call `close()`.

## Name a database server

Write a file with a list of servers, outside the repository, because it holds passwords:

```json
[{ "engine": "postgres", "host": "127.0.0.1", "port": 5432, "database": "tests", "user": "tests", "password": "..." }]
```

| Variable               | What it says                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `APP_TEST_SETUPS_FILE` | The path of this file                                        |
| `APP_TEST_SETUP`       | The place in the list, counted from 1. Without it, the first |

The database that it names has to be empty, and the user may create databases. A server on another computer needs a `ca`, its
certificate as text.

The database settings of the app are never used. The `.env` of the app is not read: a plugin that needs a setting gets it from the
variables of the test.
