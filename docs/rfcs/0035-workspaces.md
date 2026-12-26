# RFC 35: Workspaces

Status: accepted

Stories: S-028.1, S-028.3, S-014.2 and S-027.2 (the database of one workspace alone), S-024.2 (the leak test in all modes)

Decisions used: TEN-01, TEN-02, TEN-03, TEN-06, TEN-07, TEN-08, TEN-15, IDN-02

Decisions added or changed: TEN-13, by ADR 5

## Summary

An app has one workspace from its first start, and nobody has to learn about it. An app that serves many customers switches `workspaces` to `many`. Then each workspace is **shared**, in one database with others, or **isolated**, in a database of its own.

The **directory** is the list of all workspaces and says where each one is. `control-plane` keeps it. A row in the database of the data, the **local row**, has the last word on each write.

## Example

```ts
const plane = await openControlPlane({ database, history, settings });

const acme = await plane.create({ name: "acme" });
const hospital = await plane.create({ name: "hospital", isolated: true, admin });
// { ok: true, workspace: { id: "019b…", name: "hospital", isolated: true, state: "active" } }

const found = await plane.find({ name: "hospital" });
await db.transaction(found.id, async (session) => {
  /* runs in the database ws_019b… */
});
```

The code in the last line does not know where Hospital is. If the database of Hospital is down, this call fails, and one for Acme works.

## Rules

### The directory

1. There are two new settings of `core`: `workspaces`, which is `one` or `many` and by default `one`, and `controlDatabaseName`.
2. With `one`, the directory stands in the database of `databaseName`. With `many`, it stands in that of `controlDatabaseName`, on the same server and with the same account (TEN-03). If that setting is absent, it is `settings.missing`. If both names are the same, it is `settings.invalid_value`.
3. A row of the directory has the ID, the name, whether it is isolated, its database, its `placement`, its state, an `epoch`, and when it was made. `placement` is the name of the server (RFC 63), and an empty one means `main`. Until there are several servers, it is always empty. A release that finds another one there, also `main` as a text, does not open the workspace: a request gets `workspace.unavailable`, a command for it ends with that code and writes nothing, and so does the start of an app with `one`. `create` will take a placement, and refuse any but `main` until then. It never holds an address, an account or a password.
4. The ID is of version 7. A name matches `^[a-z][a-z0-9-]*$` and has at most 63 characters, so that it fits into an address. Otherwise it is `workspace.invalid_name`.
5. No statement joins the directory with a table of records.

### One workspace

6. With `one`, `runApp` makes a shared workspace with the name `default` once the database fits, and before the plugins start. If several processes start at the same moment, there is one workspace.
7. With `one`, a request that names no workspace means this one. Code that runs for no request, job or event still gets `workspace.missing` (RFC 16 rule 10).
8. With `many`, there is no default: a request that names none gets the same answer as one that names a workspace which does not exist.
9. The first `migrate expand` with `many` moves what belongs to the directory from the database of `databaseName` to the control database: the row of `default` with its ID, all of `sys_token_key` with its times and also the keys that have ended (RFC 39 rule 2), and the tables of accounts (RFC 45 rule 40). No record changes, and nobody has to sign in again. The operator makes the control database, empty, as they made the first one.
   - **It refuses while the app runs,** with `migration.still_in_use`, as long as `sys_process` has a sign of the last 60 seconds. It names the process, and nothing has changed. A process never asks again which workspace is the only one, so it would go on to save accounts in the old tables. **Silent does not mean gone** ([RFC 63](./0063-tables-that-can-grow.md)): if a row is there and silent, the move waits for 60 seconds and looks again, as `contract` does, before it closes anything.
   - **It copies everything in one transaction,** which begins with the claim of rule 37, in place of whatever an earlier try has left there.
   - **Nothing can be written in between, and no app can start.** One transaction in the old database does all of it: it first closes `sys_process` and the old tables to everybody who wants to write, the links before the users, because a sign-up takes them in this order too, then looks for a running process, reads the old rows, waits until the copy is saved, deletes them, and writes beside the records where the list has gone (rule 36). The empty tables stay, so the tables with the records are the same with one workspace and with many. An app writes its sign into `sys_process` before it reads anything else, so one that starts meanwhile waits there. After that it finds the rows gone, and ends with `workspace.list_elsewhere`. A process with `one` that was silent for 60 seconds or more, and comes back, looks at the list again before it does anything else, together with the question whether its release still fits. If its workspace is gone from there, it stops with the same code.
   - **Two rows say how far the move is:** that of the control database, and the one beside the records. As long as the second one is absent, the old rows alone are true. So after a stop, the app with `one` works as before, and the next run copies all of it anew. Once it is there, the control database with the same mark is the only right one, for ever, and if that still says `moving`, the next run writes `done`.
   - **A move that is done is never made again.** If the control database says `done` and no row stands beside the records, those were put back from a backup of before the move. Then every app and command with `many` ends with `workspace.moved_before`, and nothing has changed: the companies and accounts in the control database are newer. The text says to put back a later backup.
   - **A run that has lost its lease can wake up late.** So behind these locks it first looks for the row beside the records. If that is there, another run has moved the list, and this one changes nothing: its control database has the only copy. A new app without old rows goes the same way, with the same locks.
   - **A server that was frozen during the move can still save a link or a counted try** in the old tables. A sign-in and a password cannot come late, because they need their user, and a sign-up uses its link in the transaction that makes the user. With the row beside the records, such late rows mean nothing. The next `migrate expand` deletes them. If another of the old tables has rows then, it is `workspace.moved_before`.
   - **Two others write into the old tables without the look of the signs of life,** and could freeze right before it: a `migrate expand` with `one` that makes the first key for tokens, and an app with `one` that makes its first workspace. Both look for the row beside the records as they write: the first in the statement itself, the second in its transaction, behind its row in `sys_directory`, at which it waits for the move. If the row is there, they save nothing and end with `workspace.list_elsewhere`.
   - **Signing out can come late too.** In the empty old table it deletes nothing, while the sign-in goes on in the control database. So a sign-out that finds no row asks once more, over a connection taken anew. Before a connection is used, a server that was silent for 60 seconds has to give a sign, and there it finds that its list has gone. The answer is `system.busy`, and never that it worked.
   - An app or a command with `many` for which `migrate expand` still has something to do here waits with `migration.not_applied` (RFC 20 rule 37) and writes nothing.
10. If an app with `one` finds the row of rule 36 beside its records, or local rows and no row in its directory, it ends with `workspace.list_elsewhere`: it was switched to `many` before. Otherwise it would make a second default beside the first. The same holds if its directory has rows and none is named `default`. `addOnly` looks and adds in one step, so two processes at the same moment make one row.

### Finding one

11. `find` takes an ID or a name. If there is no such workspace, or its state is not `active`, the answer is `workspace.not_found`, the same for both.
12. A process keeps what it found. After 15 seconds it still uses it and asks again in the background, after 60 seconds it asks first. A name that was not found is kept for 5 seconds, 10,000 of them at most, the oldest go first. Requests that want the same at the same moment share one question, but only those that wait in the same line (rule 44): otherwise a member would wait behind strangers.
13. If the directory cannot be read, what is younger than 60 seconds still counts. Everything else is `workspace.unavailable`. If it is asked afresh (rule 16), nothing that was kept counts.
14. `database` asks for the place of a workspace through the option `placeOf`. Its type stands in `contracts`, because `database` does not know `control-plane`. For an isolated workspace, the place also has the home of rule 34, so `database` can compare it each time it opens a pool. Without the option, all workspaces are in the database that was opened, and rule 16 does not hold. `runApp` always gives it. If the database has a local row, `openDatabase` without it throws a `TypeError`: otherwise a forgotten option would put the records of an isolated workspace into the shared database.

### The local row

15. Each database with records has the table `sys_workspace`, with one row for each of its workspaces: the ID, the state and the `epoch`.
16. `transaction` reads the local row as its first statement, without a lock. If there is none, if it is not `active`, or if its `epoch` is not that of the place, nothing else runs. `database` then asks `placeOf` afresh, and begins once more. If the row does not fit again, the answer is `workspace.not_found`.
17. So a wrong entry in the directory cannot put a record into the wrong database. `read` does not look at the local row. **Rules 14, 16 and this one come with the first isolated workspace, or with the first state in which nobody may write (S-040).** Until then every workspace is in the one shared database and every open one is `active`, so the statement would cost each change something and find nothing.

### Creating one

18. `create` does these steps, and each one can be repeated:
    1. A row in the directory with a new ID, the state `provisioning` and `epoch` 1
    2. If isolated: the database, with its rights (rules 22 and 23), and in it as the first table `sys_workspace` with the local row, `provisioning`, and its home (rule 34)
    3. If isolated: all migrations (rule 30)
    4. The local row, `active`
    5. The state `active` in the directory

19. As long as it is `provisioning`, nobody can open it (rule 11).
20. `create` with a name that is `provisioning` goes on with that row and its ID, at the first step that is not done. If two do this at the same moment, there is one workspace. With another value of `isolated`, or a name that is `active`, it is `workspace.exists`.
21. With `one`, `create` gives `workspace.only_one`.

### An isolated workspace

22. Its database is on the server of `databaseHost`. Its name is `ws_` and the ID without hyphens, so it says nothing about the customer. `create` makes it with the account `admin`. On PostgreSQL that is `TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'`: `template1` cannot be copied while anybody is connected to it, and may have another encoding. That account needs the right to do so, otherwise it is `migration.not_allowed`.
23. The account of the app is the same as for the shared database. On PostgreSQL, `create` makes the database with `ALLOW_CONNECTIONS false`, takes the rights to connect and to make temporary tables from `PUBLIC`, gives the right to connect to this account, and only then allows connections. All four are done from outside this database, so nobody can get in before the rights are set. After a stop in between, the last three run again. On MariaDB, the rights of RFC 19 rule 52 are enough.
24. An app with a field for files cannot have an isolated workspace yet: `create` gives `workspace.storage_missing` before step 1. The RFC on keeping files gives it a storage of its own.
25. `database` has a pool for each isolated database, on both engines (ADR 5). It opens with the first call and closes when nobody used it for 60 seconds. It has at most 5 connections.
26. All these pools of a process have at most 50 connections together, beside `max` of the shared one. If all are open, an idle one of another pool is closed. If none is idle, the call waits, and rule 5 of RFC 16 holds. A connection that becomes free goes to the call that has waited longest, among those for its own workspace and those for others that have waited for 500 ms or more. If there is none of these, it goes to the one of the others that has waited longest. A call for another workspace gets a new connection, and this one is closed for it. So a busy workspace cannot keep all of them, and not each short call pays for a new connection. A workspace that has 5 already is passed over.

    The old connection is closed before the new one is opened. The server can still count it for a moment. In a trial, MariaDB counted 52 instead of 51 that way. So the page for operators asks for 10 connections more in the settings of the server than all processes together may have.

    The connection with which rule 5 of RFC 16 asks the server does not count among the 50. There is one at most for all these pools together, and its answer holds for all of them, because they are on one server.
27. When a pool opens, `database` asks `fits` (RFC 19) for this database, and again every 15 seconds while it is open. If it does not fit, or cannot be reached, each call for this workspace gives `workspace.unavailable`. The app goes on for all others, also when it starts. The report has the reason, once for each change. Until the next question the last answer counts, so when the database fits again, calls work within 15 seconds. A pool that was closed asks at once.
28. `migrate expand` and `migrate contract` do the shared database first, then the isolated ones that are `active` in the directory, one after another by their ID. If one of them fails, the others are still done. The result names each one that failed, by the ID of its workspace, and the command fails. If the shared one fails, no other is begun. For `contract`, `migration.too_early` is no failure, in no database: it goes on with the next one. The command gives this error only if nothing was contracted anywhere. One that is `provisioning` is left out, because `create` brings it up to date.
29. Each isolated database has a journal and a lease of its own. The rows of running processes (RFC 19 rule 37) stand only in the shared one. `contract` looks there, for every database.
30. A new isolated database gets what the shared one has. The first run makes the tables of the last migration that was contracted there (RFC 19 rule 61) and writes all up to it as finished. The later ones are then expanded. So no older release that still runs meets a stricter rule there, and nobody waits 24 hours. If the files have another state than that database, it gives `migration.not_applied` or `migration.release_too_old` before step 1.
31. `database reset` also deletes the isolated databases of this directory whose home fits (rule 35), and those that are only begun (rule 35). It says how many before it asks, and names each one that it leaves, by the ID of its workspace. After the tables of the shared database it removes those of the directory, still under the lease. It does not ask the table of rule 36, and only looks whether the control database belongs to another app (rule 37). So after a stop in the middle, a second one does the rest.

### Members

32. `addMember` writes one row into `sys_member`, `active` and of the kind `person`, with the name if one is given (RFC 50), and one for each of the given roles (RFC 38 rule 26), in the database of the workspace. A role that is neither `owner` nor among `known` gives `input.invalid`, which names it, before anything is written. It gives the ID of the member. If the user has a row there already, it gives the ID of that one and changes nothing. It does not say whether that member is active. Whoever lets somebody in by it looks at the state too (RFC 38 rule 25).
33. Only the kit of RFC 33 and the command `member add` (RFC 38) call it for now. Signing up makes a member in the same way, in its own transaction (RFC 45 rule 44). How a person gets in, their roles and the history of that are up to the RFC on signing in (S-059).

### To which app a database belongs

34. The local row of an isolated workspace has its **home**: the name of the control database, as the server gives it on the connection of the directory. It is never taken from the settings or from the directory itself. Two databases on one server cannot have the same name, so a copy of a directory beside the real one always has another.
35. When a pool for an isolated database opens (rule 27), and before `create`, `migrate` or `database reset` changes one, the home is compared with that name. If it differs or is absent, the database belongs to another app, or to the one from which this directory was copied. It is not touched: calls get `workspace.unavailable`, the report says that it belongs to another directory, and a command leaves it alone and names it. For `migrate`, that is no failure. `create` that goes on with such a row (rule 20) gives `workspace.other_home`.

    For `create` and `database reset`, a database without a local row and without a table of a collection is only **begun**: it belongs to nobody yet. `create` goes on with it at step 2, and `reset` removes it. So a `create` that was stopped before the local row was written can go on, on MariaDB also between the table and its row. The local row is only added there, and never replaces one. If somebody else added it first, the home is compared again.
36. The control database has one row in `sys_directory_home`: its own name and that of the shared database, both as the server gives them, how far the move is, and a **mark**. That is 32 random hexadecimal digits, made with the row and never changed. The same table stands in the shared database. It is empty with `one`, and gets one row, once and for ever, that says where the directory has gone: the same two names, and the mark. The transaction that deletes the old rows writes it (rule 9). An app that has `many` from the beginning writes it after its claim, and before the control database says `done`.

    So `migrate expand` knows from both rows and the old ones what to do. Rule 37 comes first:

    | Beside the records | In the control database     | Old rows | Then                                                                                                                 |
    | ------------------ | --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
    | No row             | No row, or `moving`         | Yes      | It moves them                                                                                                        |
    | No row             | No row, or `moving`         | No       | If the records have workspaces: `workspace.list_elsewhere`. Otherwise it is a new app, and begins with an empty list |
    | No row             | `done`                      |          | `workspace.moved_before`                                                                                             |
    | A row              | The same mark               |          | It writes `done` if that is missing                                                                                  |
    | A row              | No row, or a different mark |          | `workspace.list_elsewhere`, and the text names the database where the list is                                        |

    **A new app never takes over what lies in the control database.** An earlier try can have left a whole copy there, with accounts of people who never signed up in this app. So the transaction of the claim deletes every row of the directory, the keys and the accounts there, and only after that the row is written beside the records. It deletes only while its own locked row says `moving`, and never once that says `done`.

    The last case is a control database with which somebody began once, and then went on with another one. It can have a whole copy, with passwords and keys that do not count any more. The text says that it should be emptied. If the settings name the right database already, and the list is not in it, that one was lost or made anew: then the text says that it needs its backup.

    The mark does not tell a copy from the real one. Whoever names a copy under another name works with the accounts and passwords of the day on which it was made (rule 37). That is what somebody wants who puts back a backup under a new name, and a mistake for whoever tries something out. So as long as the control database has another name than the one beside the records, each start and `migrate expand` give a warning with both names.
37. At each start and before each command, both names are compared with those of now. If its own name is the same and that of the shared database is not, the app or the command ends with `workspace.other_app`, and nothing has changed: two apps name the same control database. If its own name differs, this is a copy or was renamed. It goes on, and rule 35 keeps it from the databases that are not its own. **Two apps can name the same empty control database at the same moment,** and the lease of migrations stands beside the records, so it holds neither of them back. So the transaction that first writes there begins with this row, before it deletes or adds anything else, and never replaces that of another app. The second one waits for it, finds the row, and ends with `workspace.other_app`.
38. A real control database that was renamed goes on, with the warning of rule 36, until it gets its old name back. A shared one has to get it back at once, such as one that was restored from a backup under another name. The text of `workspace.other_app` names both causes: another app has this control database, or the shared database of this app has another name than before. The command of S-086.3 will write a new home. An app that moves to another server with the names it had needs nothing.

### Reaching the directory

39. `control-plane` reads and changes the directory only through functions of `database` with a name, because a session refuses a table without `workspace_id` (RFC 16 rules 36 and 52). They take values, and never a statement or the name of a table. The same holds for making and deleting the database of a workspace.
40. The account of the app gets the rights to read, add and change in `sys_directory` and `sys_workspace`, and to read `sys_directory_home` and `sys_token_key` (RFC 39 rule 2). It may delete in none of them. RFC 45 rule 39 has its rights in the tables of accounts. In an isolated database it only reads the local row, which `create` writes with `admin`.
41. `openControlPlane` takes `makeDatabase`, for tests alone: a function that makes the database of an isolated workspace in place of rule 22, and gives its name. It is called before step 1 of rule 18, so the row of the directory has this name from the beginning. `makeWorkspaceDatabase` then gets the name as `database`, and does everything of step 2 but the making. The kit of RFC 33 passes `makeTestDatabase`, so what a killed run leaves behind has a name with `check_` and is removed by its rule 5. No setting reaches this option.

### In a running app

42. With `many`, the app opens the control database with a pool of its own: at most 5 connections, and one beside them for what has to work when all are busy, as the other pool has one ([RFC 63](./0063-tables-that-can-grow.md)). Over that one, the keys for tokens are read with every sign of life. With `one`, it is the same database and the same pool. In the control database, and nowhere else, are the directory, the keys for tokens, and what belongs to users: accounts, sign-ins and the counted tries. Members, tokens and everything else of a workspace are in the shared database. `sys_process` stands there too, and its `connections` counts both pools: 17 with the setting 10.
43. Nobody waits for a connection to one of the two while they hold one to the other. Otherwise two requests could wait for each other. What needs both asks one after the other, and hands on what it found as values. So the keys are read before the transaction that saves a token ([RFC 63](./0063-tables-that-can-grow.md)), and no transaction covers both databases.
44. Each question of a request to the control database waits in a line of [RFC 64](./0064-fair-turns.md), also one to the directory: with a sign-in, the one of [RFC 36](./0036-answering-requests.md) rule 16. With a token, that of its workspace. A signed message waits in that of new sign-ins while its workspace is looked for, and then in that of the workspace. Everybody else waits in that of those who are not signed in. What the app asks again in the background (rule 12) waits in its own line.
45. The app starts once both databases fit (RFC 19). The tables of the framework in the control database are looked at like those in the other one: a database from before the first release is refused, and what a later release changes there is up to the RFC that says it for all of them. `controlDatabaseName` counts like `databaseName` when the app decides whether it may run in development (RFC 31). While the control database cannot be reached:

    | Who asks                                                   | Hears                                                                                                             |
    | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
    | With a sign-in                                             | `system.busy`: nobody can say who that is. It does not matter whether the workspace is known                      |
    | With a token whose seal fits a key                         | Goes on for 60 seconds after its workspace was last looked up (rule 13). Then `workspace.unavailable`             |
    | With a token whose seal fits none                          | `auth.required`, and `system.busy` once the keys were read 60 seconds ago or more (RFC 63)                        |
    | A signed message, or an open route that needs a workspace  | As with a token: goes on for 60 seconds, then `workspace.unavailable`                                             |
    | Somebody who wants a new token, and whose own token counts | `workspace.unavailable`: the key stands in the control database. With a sign-in, the first line comes before that |
    | An open route that needs none                              | Goes on                                                                                                           |

46. What a process keeps in memory for later requests is the same for all workspaces, or stands there under the ID of its workspace. The same for all: what roles allow, the texts of statements, and the keys. Under the ID: limits on requests, and marks of pages. What is known of a sign-in stands under the names by which a request named the workspace, and decides about its line alone ([RFC 36](./0036-answering-requests.md) rule 16). The one exception is the limit of an open route, which counts a sender for all workspaces together ([RFC 60](./0060-around.md)). What an app makes once ([RFC 59](./0059-services-and-the-registry.md)) belongs to all workspaces, so whoever keeps something of a customer in it has to do the same.
47. Until rules 22 to 31 are built, `create` takes no `isolated`, and a row of the directory with a database of its own is treated like one with another `placement` (rule 3).
48. With `one`, `workspace.list_elsewhere` comes right after the sign of rule 9, and before everything else that the app or a command asks the database, also before the keys. A command writes no sign, and looks before it writes. After that, the move can still come in between. So `key new tokens` locks the rows of the keys in its transaction: the move waits for it, or it finds none and makes no key. `member add` needs no lock, because it writes nothing that moves: the member stands with the records, under an ID of the workspace that stays the same. `migrate expand` has the lease of migrations, so no move runs beside it. If it was frozen for so long that the lease has run out, its last statement looks for the move itself (rule 9). So `runApp`, `migrate expand`, `key new tokens`, `member add` and `workspace create` make no new key and no second `default` after an app was switched to `many`. It is the answer too if the directory has more than one row. With `many`, it comes from the table of rule 36.

### What the code of an app knows of its workspace

49. **`workspace` is the ID of the workspace for which the code works.** It stands in the object of a route, of a rule around it, of `load`, of a service and of a job, and in the `ctx` of an action and of every hook, also in those of plugins. It is there with `one` as well, so the same code works with both. Code can only read it: nothing that code says leads to another workspace. After the end of the code it answers as before, like `now`.

    ```ts
    export const rates = service("rates", ({ workspace, use }) => ({
      // One client for the whole app, so what it keeps stands under the ID of the company.
      today: () => use(rateClient).ratesFor(workspace),
    }));
    ```

50. An open route that needs no workspace has none, and nobody looks for one only because the code could ask. There `workspace` is `undefined`, and the type says so. It is a text wherever the route has `data`. In a service it is always a text for the type. If a route or a rule without a workspace uses such a service, reading `workspace` throws, as reading a record does there. The `create` of a `singleton` belongs to all workspaces and gets none.
51. The name of the workspace stands nowhere in code: it is part of addresses, and `linkTo` writes it there. What a company is called for its people is a record of the app.
52. **`linkTo(path)` of RFC 58 is also there in an action, in every hook, in a service and in a job.** In a request it gives the same address as in the route. On an open route that has looked for no workspace, it takes the name as the request gives it, so that a page below `/w/acme` keeps its visitors there. **But only a name that a workspace can have by its form (rule 4).** Any other counts as none, and the address has no `/w/`: put into a host, a name such as `evil.example.net/` would lead to another website. Work without a request, such as a job or a command, gets the one with `/w/<name>`, as after a signed message. The name is looked up before the code begins, by rule 12. If that is impossible, the code begins all the same, and only `linkTo` throws `workspace.unavailable`: a job that needs no link goes on while the control database is away, and one that needs it is tried again.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 16 rule 38. `sys_directory` belongs to the framework, so it has no `workspace_id`:

```sql
CREATE TABLE "sys_directory" (
  "id"         uuid                     NOT NULL PRIMARY KEY,
  "name"       varchar(63) COLLATE "C"  NOT NULL,
  "database"   varchar(63) COLLATE "C",             -- absent: the shared one
  "placement"  varchar(63) COLLATE "C",             -- absent: the main server
  "state"      varchar(16) COLLATE "C"  NOT NULL,   -- 'provisioning' or 'active'
  "epoch"      bigint                   NOT NULL,
  "created_at" timestamptz(3)           NOT NULL,
  UNIQUE ("name")                                   -- named by RFC 17 rules 18 and 19
);
CREATE TABLE "sys_directory_home" (
  "one"       smallint                 NOT NULL PRIMARY KEY, -- always 1
  "directory" varchar(64) COLLATE "C"  NOT NULL,
  "shared"    varchar(64) COLLATE "C"  NOT NULL,
  "move"      varchar(8) COLLATE "C"   NOT NULL, -- 'moving' or 'done': rule 9
  "mark"      varchar(32) COLLATE "C"  NOT NULL  -- the same in both databases: rule 36
);
CREATE TABLE "sys_workspace" (
  "workspace_id" uuid                     NOT NULL PRIMARY KEY,
  "state"        varchar(16) COLLATE "C"  NOT NULL,
  "epoch"        bigint                   NOT NULL,
  "home"         varchar(64) COLLATE "C"             -- rule 34. Absent: in the shared database
);
```

`migrate expand` makes them before the first table of a collection, as RFC 19 does with its own. `sys_directory_home` stands in both databases (rule 36).

In `contracts`:

```ts
export interface Place {
  readonly isolated?: { readonly database: string; readonly home: string }; // rule 34. Absent: the shared database
  readonly epoch: number;
}
export type PlaceOf = (workspaceId: string, fresh: boolean) => Promise<Place | undefined>; // rule 14
```

In `database`:

```ts
export interface DirectoryRow {
  readonly id: string;
  readonly name: string;
  readonly database?: string; // absent: the shared one
  readonly state: "provisioning" | "active";
  readonly epoch: number;
}
export interface Directory {
  /** Its own name, as the server gives it: the home of rule 34. */
  readonly home: string;
  find(by: { readonly id: string } | { readonly name: string }): Promise<DirectoryRow | undefined>;
  list(): Promise<readonly DirectoryRow[]>; // by ID
  add(row: DirectoryRow): Promise<"added" | "there">; // by name
  addOnly(row: Pick<DirectoryRow, "id" | "name">): Promise<"added" | "there" | "elsewhere">; // rule 10
  activate(id: string): Promise<void>;
  close(): Promise<void>;
}
export function openDirectory(options: DatabaseOptions): Promise<Directory>;
export function makeWorkspaceDatabase(
  admin: Omit<DatabaseOptions, "name">,
  what: {
    readonly workspaceId: string;
    readonly home: string;
    readonly app: AppAccount;
    readonly database?: string; // one that is there already: rule 41
  },
): Promise<string>; // its name. Step 2 of rule 18, may be repeated
export function removeWorkspaceDatabase(
  admin: Omit<DatabaseOptions, "name">,
  what: { readonly database: string; readonly home: string },
): Promise<"removed" | "other_home">;
```

`AppAccount` is `app` of RFC 19 rule 52.

In `control-plane`:

```ts
export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly isolated: boolean;
  readonly state: "provisioning" | "active";
}
export interface CreateWorkspace {
  readonly name: string;
  readonly isolated?: boolean;
  readonly admin?: Omit<DatabaseOptions, "keyOf" | "max" | "signal" | "name">; // needed if isolated
}
export type CreateOutcome =
  | { readonly ok: true; readonly workspace: Workspace }
  | { readonly ok: false; readonly code: string; readonly message: string };
export interface ControlPlane {
  create(what: CreateWorkspace, signal?: AbortSignal): Promise<CreateOutcome>;
  find(by: { readonly id: string } | { readonly name: string } | "only"): Promise<Workspace | undefined>;
  list(): Promise<readonly Workspace[]>; // by ID, for rule 28
  readonly placeOf: PlaceOf;
}
export function addMember(
  database: Database,
  workspaceId: string,
  member: {
    readonly roles: readonly string[];
    readonly known: readonly string[]; // the names from `access/`
    readonly user?: string;
    readonly name?: string;
  },
): Promise<{ readonly id: string; readonly state: "active" | "suspended" | "removed" }>;
```

`DatabaseOptions` and `Database` are those of RFC 16. `control-plane` may import `database` for this: one more name in the table of imports.

## Errors

| Code                        | When                   | What the caller can do                                                                         |
| --------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------- |
| `workspace.not_found`       | Rules 8, 11 and 16     | Look at the name                                                                               |
| `workspace.unavailable`     | Rules 3, 13, 27 and 35 | Try again later. The report has the reason                                                     |
| `workspace.invalid_name`    | Rule 4                 | Choose another name                                                                            |
| `workspace.exists`          | Rule 20                | Choose another name                                                                            |
| `workspace.only_one`        | Rule 21                | Set `workspaces` to `many`                                                                     |
| `workspace.list_elsewhere`  | Rules 10 and 36        | Set `workspaces` back to `many`, or name the control database that the text names              |
| `workspace.storage_missing` | Rule 24                | Create it as shared                                                                            |
| `workspace.moved_before`    | Rule 9                 | Put back a backup of the shared database from after the move                                   |
| `workspace.other_app`       | Rule 37                | Another app: a control database of its own. The same app: the old name for the shared database |
| `workspace.other_home`      | Rule 35                | Choose another name, or go on in the app that began it                                         |

Rule 18 also passes on the codes of RFC 19, such as `migration.running` when somebody else creates the same one. No text to a caller names a database, a server or an account.

## Security and tenancy

- **What keeps workspaces apart:** in the shared database, RFC 16 rule 52 and the keys. In an isolated one also the connection itself, which belongs to that database alone.
- **What isolated does not mean:** the account of the app can read every database. Whoever has its password reads all. Processes, memory and logs are common too.
- **A copy beside the real app** reads, changes and deletes no isolated database of the real one, also in development and with a reset (rules 34 to 37). That keeps S-086 for these databases. The shared database and the question which of two is the real app are up to the RFC on S-086.
- **Who may create one:** nobody through a request. The operator makes one with the command `workspace create <name>`, and its first member with `member add --workspace` (RFC 38 rule 25). An action comes with signing up for a workspace of one's own, because there each new one needs a first owner who does not run the platform (S-028.2).
- **Finding out names:** a wrong name and one that is not ready give the same answer. While the database of an isolated workspace is down, its name can be found out (S-028).
- **Two at once, a repeat, a crash:** rules 6, 9, 18 and 20.

## What we did not choose, and why

| Alternative                                                     | Why not                                                                                                                                  |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| One pool for each MariaDB server                                | ADR 5: one forgotten name of a database would reach another customer, and its speed was never measured                                   |
| No local row                                                    | A process with an old entry could write into a database that a workspace has left. The price is one short statement for each transaction |
| An ID of the app in the directory and in each isolated database | A copy of the directory has the same ID, so it would say nothing                                                                         |
| A server of its own for an isolated workspace                   | The directory would need addresses and secrets. The table can get them later without a change to any record                              |
| Creating databases with the account of the app                  | A fault in the app could then make and delete databases                                                                                  |
| `migrate` stops at the first database that fails                | One broken customer would hold up the update of all others                                                                               |

## How to test it

On both databases.

| Rules        | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5       | Each wrong setting and name. The statements of a run of all tests: none names the directory and another table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 6, 7         | Ten processes start an empty app at the same moment: one workspace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 8 to 10      | From `one` to `many`, stopped between the two steps, and back: the same IDs, and the error of rule 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 11 to 14     | With a clock of the test: 14, 16, 59 and 61 seconds, with and without a directory that answers. 10,001 wrong names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 15 to 17     | A local row that is absent, has another `epoch`, or is not `active`: no record is written, and `placeOf` was asked twice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 18 to 21, 35 | Stopped after each step, and inside step 2: after the database, and after the table without its row. Then again: one workspace, open only at the end. The same, and then `database reset`: no database is left. Two at once                                                                                                                                                                                                                                                                                                                                                                                                        |
| 22 to 26     | Hospital works, and the shared database has no row of it. Another account cannot connect. 12 isolated workspaces at once, with 50 connections at most. A connection becomes free: with a call for the same workspace, without one, and with one for another workspace that has waited 499 and 500 ms, and with both above 500 ms, where the older one gets it                                                                                                                                                                                                                                                                      |
| 27           | The database of Hospital is away, too old, and too new: Acme works, also after a new start. When it is back, Hospital works without one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 28 to 30     | Three isolated databases, the second one locked: the third one is done, and the result names the second. An old process keeps all of them from contracting                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 28           | `contract` when nothing is ready in the shared one, but in Hospital: Hospital is done, and the command succeeds. `create` stopped after steps 1, 2 and 3, then `migrate expand`: it succeeds, and `create` ends well                                                                                                                                                                                                                                                                                                                                                                                                               |
| 9, 14        | `many` without `migrate expand`: it waits, and starts after it. A local row, and `openDatabase` without `placeOf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 34 to 38     | A dump of both databases beside the real ones, on the same server. With the copy: start and write to Hospital, `migrate contract`, `database reset`. The real Hospital is the same as before, byte for byte in a dump, also when the pool of Hospital was closed and opens again. A new isolated workspace of the copy works, and its reset deletes that one. Two apps that name one control database: start, `migrate` and reset end with `workspace.other_app`. Both databases on another server with the same names: all works. `many` from the first start, then the shared database under another name: `workspace.other_app` |
| 39, 40       | As the account of the app: delete from each of the three tables, and change the home: refused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 32           | The same user twice: one member                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 49 to 52     | Two companies in one app, asked at the same moment: a route, a rule, `load`, a service, an action, a hook and a job each say the ID of their own. An open route without a company: `undefined`, and the directory is not asked. With `one`: the same code gives the one ID. `linkTo` in a job, and while the control database is away: the job without a link ends, the other one is tried again                                                                                                                                                                                                                                   |

The leak test of RFC 33 runs with shared, with isolated and with both kinds of workspaces. So does the exit test of the stage.

**Tried so far:** rules 22 and 23 on PostgreSQL 16.16, with 436 stops in between: no record was lost. A stop during the probe of RFC 19 rule 15 can leave an empty table `sys_try_…` behind.

**Not tried yet:** everything else, and a PostgreSQL server that was set up with another encoding. Rules 22, 23 and 26 were tried on both servers with a sketch. The trial of Q-TEN-6 is about the other choice (ADR 5).

## Left out

- The system workspace and its members, creating by an action or a command, the first owner, and global collections: with signing in.
- Other states than `active`, moving, exporting and deleting (TEN-06, TEN-10, S-040). `epoch` and `state` are there for them. That RFC also has to say what happens to a transaction that read the local row before it changed, and to `read`, which does not look at it (rule 17).
- Several shared databases, other servers and regions (TEN-04, TEN-08, TRU-11). Migrations in waves (OPS-10).
- Files, jobs and the feed of an isolated workspace: each with its own RFC.
- Working while the directory is away for longer than rule 13 says.

## Changes to other RFCs

- **RFC 16:** rules 11 and 12, `placeOf` in `DatabaseOptions`.
- **RFC 19:** the rights of rule 40, in its rule 53. `expand` can be told with which migration a new database begins (rule 30). The rows of processes for `contract` come from the shared database (rule 29).
- **RFC 20:** the settings of rule 1, and rule 6 after the database fits.
- **RFC 26:** rules 28 and 31. **RFC 33:** `workspace({ isolated })` makes one through `create`, and rule 45 runs in all three modes. Both follow in the pull request of whichever is merged last.

## Changes

- 2026-12-23, after the reviews: rules 34 to 41 are new, and 9, 13, 14, 18, 27, 28 and 31 say more. A copy of the directory on the same server could have changed and deleted the real isolated databases.
- 2026-12-23, rules 22 and 23: from which template, and in which order. Before, somebody else could connect for a moment, and see the names of the tables.
- 2026-12-23, rule 26: who gets a connection that becomes free. In a trial with 12 isolated databases and 200 clients, "the longest waiter first" answered 5,000 short calls in 20 seconds on PostgreSQL, and this rule 38,000 to 52,000. On MariaDB it was 23,000 to 25,000 against 30,000 to 47,000. In one of two runs on MariaDB, 42 calls of one workspace still waited 2 seconds in vain.
- 2026-12-23, rules 9, 32 and 40: the roles of a new member, and the key for the seal of tokens (RFC 38 and 39).
- 2026-12-23, rules 9 and 40: the tables of accounts (RFC 45).
- 2026-12-23, by RFC 50, rule 32: a member can have a name.
- 2026-12-24, rule 10: a directory without a row named `default`, and `addOnly`.
- 2026-12-24, by S-089, rules 32 and 33: the state of the member, and who else makes one.
- 2026-12-25, by RFC 63, rule 3: on which server a workspace lies.
- 2026-12-25, rules 9 and 42 to 48: how an app is switched to many workspaces, and what it does with them while it runs. The local row is read once it can say something (rule 17). The command `workspace create`.
- 2026-12-25, rules 9 and 48: the old tables stay, empty, and what each command locks beside the move.
- 2026-12-25, rule 37: two apps that take the same control database at the same moment. Rule 46: under what a sign-in is remembered.
- 2026-12-25, rules 9, 10, 36 and 48: a mark on both sides says which control database is the right one, also if somebody began with another one. Late rows of a frozen server.
- 2026-12-26, rules 9 and 45: in which order the move locks, a run that wakes up late, signing out late, and a new token while the control database is away.
- 2026-12-26, rules 12 and 49 to 52: who shares a question to the directory, and what code knows of its workspace. Without the ID, nobody could keep something of a company in a `singleton`.
- 2026-12-26, rule 32: `addMember` gives only the ID. What `member add` does for somebody who is there is RFC 38 rule 25.
