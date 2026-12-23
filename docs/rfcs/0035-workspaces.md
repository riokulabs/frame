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
3. A row of the directory has the ID, the name, whether it is isolated, its database, its state, an `epoch`, and when it was made. It never holds an address, an account or a password.
4. The ID is of version 7. A name matches `^[a-z][a-z0-9-]*$` and has at most 63 characters, so that it fits into an address. Otherwise it is `workspace.invalid_name`.
5. No statement joins the directory with a table of records.

### One workspace

6. With `one`, `runApp` makes a shared workspace with the name `default` once the database fits, and before the plugins start. If several processes start at the same moment, there is one workspace.
7. With `one`, a request that names no workspace means this one. Code that runs for no request, job or event still gets `workspace.missing` (RFC 16 rule 10).
8. With `many`, there is no default: a request that names none gets the same answer as one that names a workspace which does not exist.
9. The first `migrate expand` with `many` makes the directory in the control database, copies the row of `default` with its ID, and only then deletes the old one. If it is stopped between the two, the next one goes on. No record changes.
10. If an app with `one` finds local rows and no row in its directory, it ends with `workspace.list_elsewhere`: it was switched to `many` before. Otherwise it would make a second default beside the first.

### Finding one

11. `find` takes an ID or a name. If there is no such workspace, or its state is not `active`, the answer is `workspace.not_found`, the same for both.
12. A process keeps what it found. After 15 seconds it still uses it and asks again in the background, after 60 seconds it asks first. A name that was not found is kept for 5 seconds, 10,000 of them at most, the oldest go first.
13. If the directory cannot be read, what is younger than 60 seconds still counts. Everything else is `workspace.unavailable`.
14. `database` asks for the place of a workspace through the option `placeOf`. Its type stands in `contracts`, because `database` does not know `control-plane`. Without the option, all workspaces are in the database that was opened, and rule 16 does not hold.

### The local row

15. Each database with records has the table `sys_workspace`, with one row for each of its workspaces: the ID, the state and the `epoch`.
16. `transaction` reads the local row as its first statement, without a lock. If there is none, if it is not `active`, or if its `epoch` is not that of the place, nothing else runs. `database` then asks `placeOf` afresh, and begins once more. If the row does not fit again, the answer is `workspace.not_found`.
17. So a wrong entry in the directory cannot put a record into the wrong database. `read` does not look at the local row.

### Creating one

18. `create` does these steps, and each one can be repeated:
    1. A row in the directory with a new ID, the state `provisioning` and `epoch` 1
    2. If isolated: the database, with its rights (rules 22 and 23)
    3. If isolated: all migrations (rule 28)
    4. The local row, `active`
    5. The state `active` in the directory

19. As long as it is `provisioning`, nobody can open it (rule 11).
20. `create` with a name that is `provisioning` goes on with that row and its ID, at the first step that is not done. If two do this at the same moment, there is one workspace. With another value of `isolated`, or a name that is `active`, it is `workspace.exists`.
21. With `one`, `create` gives `workspace.only_one`.

### An isolated workspace

22. Its database is on the server of `databaseHost`. Its name is `ws_` and the ID without hyphens, so it says nothing about the customer. `create` makes it with the account `admin`. That account needs the right to do so, otherwise it is `migration.not_allowed`.
23. The account of the app is the same as for the shared database. On PostgreSQL, `create` takes the right to connect from `PUBLIC` and gives it to this account. On MariaDB, the rights of RFC 19 rule 52 are enough.
24. An app with a field for files cannot have an isolated workspace yet: `create` gives `workspace.storage_missing` before step 1. The RFC on keeping files gives it a storage of its own.
25. `database` has a pool for each isolated database, on both engines (ADR 5). It opens with the first call and closes when nobody used it for 60 seconds. It has at most 5 connections.
26. All these pools of a process have at most 50 connections together, beside `max` of the shared one. If all are open, an idle one of another pool is closed. If none is idle, rule 5 of RFC 16 holds.
27. When a pool opens, `database` asks `fits` (RFC 19) for this database, and again every 15 seconds while it is open. If it does not fit, or cannot be reached, each call for this workspace gives `workspace.unavailable`. The app goes on for all others, also when it starts. The report has the reason, once for each change. When the database fits again, the next call works.
28. `migrate expand` and `migrate contract` do the shared database first, then the isolated ones, one after another by their ID. If one of them fails, the others are still done. The result names each one that failed, by the ID of its workspace, and the command fails. If the shared one fails, no other is begun.
29. Each isolated database has a journal and a lease of its own. The rows of running processes (RFC 19 rule 37) stand only in the shared one. `contract` looks there, for every database.
30. A new isolated database gets what the shared one has. The first run makes the tables of the last migration that was contracted there (RFC 19 rule 61) and writes all up to it as finished. The later ones are then expanded. So no older release that still runs meets a stricter rule there, and nobody waits 24 hours. If the files have another state than that database, it gives `migration.not_applied` or `migration.release_too_old` before step 1.
31. `database reset` also deletes the isolated databases of this directory. It says how many before it asks.

### Members

32. `addMember` writes one row into `sys_member`, `active` and of the kind `person`, in the database of the workspace. It gives the ID of the member. If the user has a row there already, it gives the ID of that one and changes nothing.
33. Only the kit of RFC 33 calls it for now. How a person gets in, their roles and the history of that are up to the RFC on signing in (S-059).

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 16 rule 38. `sys_directory` belongs to the framework, so it has no `workspace_id`:

```sql
CREATE TABLE "sys_directory" (
  "id"         uuid                     NOT NULL PRIMARY KEY,
  "name"       varchar(63) COLLATE "C"  NOT NULL,
  "database"   varchar(63) COLLATE "C",             -- absent: the shared one
  "state"      varchar(16) COLLATE "C"  NOT NULL,   -- 'provisioning' or 'active'
  "epoch"      bigint                   NOT NULL,
  "created_at" timestamptz(3)           NOT NULL,
  CONSTRAINT "sys_uq_directory_name" UNIQUE ("name")
);
CREATE TABLE "sys_workspace" (
  "workspace_id" uuid                     NOT NULL PRIMARY KEY,
  "state"        varchar(16) COLLATE "C"  NOT NULL,
  "epoch"        bigint                   NOT NULL
);
```

`migrate expand` makes both before the first table of a collection, as RFC 19 does with its own.

In `contracts`:

```ts
export interface Place {
  readonly database?: string; // absent: the shared one
  readonly epoch: number;
}
export type PlaceOf = (workspaceId: string, fresh: boolean) => Promise<Place | undefined>; // rule 14
```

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
export function addMember(database: Database, workspaceId: string, userId?: string): Promise<string>;
```

`DatabaseOptions` and `Database` are those of RFC 16. `control-plane` may import `database` for this: one more name in the table of imports.

## Errors

| Code                        | When               | What the caller can do                     |
| --------------------------- | ------------------ | ------------------------------------------ |
| `workspace.not_found`       | Rules 8, 11 and 16 | Look at the name                           |
| `workspace.unavailable`     | Rules 13 and 27    | Try again later. The report has the reason |
| `workspace.invalid_name`    | Rule 4             | Choose another name                        |
| `workspace.exists`          | Rule 20            | Choose another name                        |
| `workspace.only_one`        | Rule 21            | Set `workspaces` to `many`                 |
| `workspace.list_elsewhere`  | Rule 10            | Set `workspaces` back to `many`            |
| `workspace.storage_missing` | Rule 24            | Create it as shared                        |

Rule 18 also passes on the codes of RFC 19, such as `migration.running` when somebody else creates the same one. No text to a caller names a database, a server or an account.

## Security and tenancy

- **What keeps workspaces apart:** in the shared database, RFC 16 rule 52 and the keys. In an isolated one also the connection itself, which belongs to that database alone.
- **What isolated does not mean:** the account of the app can read every database. Whoever has its password reads all. Processes, memory and logs are common too.
- **Who may create one:** nobody through a request. `create` has no action and no command yet. Both come with signing in, because each new workspace needs a first owner who does not run the platform (S-028.2).
- **Finding out names:** a wrong name and one that is not ready give the same answer. While the database of an isolated workspace is down, its name can be found out (S-028).
- **Two at once, a repeat, a crash:** rules 6, 9, 18 and 20.

## What we did not choose, and why

| Alternative                                      | Why not                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| One pool for each MariaDB server                 | ADR 5: one forgotten name of a database would reach another customer, and its speed was never measured                                   |
| No local row                                     | A process with an old entry could write into a database that a workspace has left. The price is one short statement for each transaction |
| A server of its own for an isolated workspace    | The directory would need addresses and secrets. The table can get them later without a change to any record                              |
| Creating databases with the account of the app   | A fault in the app could then make and delete databases                                                                                  |
| `migrate` stops at the first database that fails | One broken customer would hold up the update of all others                                                                               |

## How to test it

On both databases.

| Rules    | Test                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | Each wrong setting and name. The statements of a run of all tests: none names the directory and another table                                              |
| 6, 7     | Ten processes start an empty app at the same moment: one workspace                                                                                         |
| 8 to 10  | From `one` to `many`, stopped between the two steps, and back: the same IDs, and the error of rule 10                                                      |
| 11 to 14 | With a clock of the test: 14, 16, 59 and 61 seconds, with and without a directory that answers. 10,001 wrong names                                         |
| 15 to 17 | A local row that is absent, has another `epoch`, or is not `active`: no record is written, and `placeOf` was asked twice                                   |
| 18 to 21 | Stopped after each step, then again: one workspace, open only at the end. Two at once                                                                      |
| 22 to 26 | Hospital works, and the shared database has no row of it. Another account cannot connect. 12 isolated workspaces at once, with 50 connections at most      |
| 27       | The database of Hospital is away, too old, and too new: Acme works, also after a new start. When it is back, Hospital works without one                    |
| 28 to 30 | Three isolated databases, the second one locked: the third one is done, and the result names the second. An old process keeps all of them from contracting |
| 32       | The same user twice: one member                                                                                                                            |

The leak test of RFC 33 runs with shared, with isolated and with both kinds of workspaces. So does the exit test of the stage.

**Not tried yet:** all of this. To try before it is built: rules 22, 23 and 26 on both servers. The trial of Q-TEN-6 is about the other choice (ADR 5).

## Left out

- The system workspace and its members, creating by an action or a command, the first owner, and global collections: with signing in.
- Other states than `active`, moving, exporting and deleting (TEN-06, TEN-10, S-040). `epoch` and `state` are there for them.
- Several shared databases, other servers and regions (TEN-04, TEN-08, TRU-11). Migrations in waves (OPS-10).
- Files, jobs and the feed of an isolated workspace: each with its own RFC.
- Working while the directory is away for longer than rule 13 says.

## Changes to other RFCs

- **RFC 16:** rules 11 and 12, `placeOf` in `DatabaseOptions`.
- **RFC 19:** `expand` can be told with which migration a new database begins (rule 30). The rows of processes for `contract` come from the shared database (rule 29).
- **RFC 20:** the settings of rule 1, and rule 6 after the database fits.
- **RFC 26:** rules 28 and 31. **RFC 33:** `workspace({ isolated })` makes one through `create`, and rule 45 runs in all three modes. Both follow in the pull request of whichever is merged last.

## Changes

None.
