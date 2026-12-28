# RFC 19: Running a migration

Status: accepted

Stories: S-027.1 to S-027.3, without the fields that a plugin adds to a collection of another owner

Decisions used: DAT-02, DAT-15, DAT-27, FND-02, OPS-01, OPS-11, OPS-13, CON-16

Decisions added or changed: none

## Summary

`expand` and `contract` turn the list of changes in a migration (RFC 18) into steps for the engine in use, and write down each step before and after it runs. So a run that was killed goes on where it stopped. `fits` tells a release
whether the database is right for it.

## Example

The migration of RFC 18 adds `dueAt` to `ticket`, renames `subject` to `title`, makes `team` required and removes `resolution`:

```ts
const read = await readHistory("/srv/helpdesk");
if (!read.ok) throw new Error("see read.problems");
const { history } = read;
await expand({ database, history, work });
// a day later, when no process of the old release runs
await contract({ database, history, work });
```

On PostgreSQL, this is what runs:

| Part     | Change              | Steps                                                                                                     |
| -------- | ------------------- | --------------------------------------------------------------------------------------------------------- |
| Expand   | add `dueAt`         | `ADD COLUMN "due_at"`                                                                                     |
| Expand   | rename `subject`    | None. The column stays `subject`                                                                          |
| Contract | require `team`      | Count tickets without one. Then a check `NOT VALID`, `VALIDATE`, `SET NOT NULL`, and the check is dropped |
| Contract | remove `resolution` | Remove its values from the history, then `DROP COLUMN "resolution"`                                       |

## Rules

### From changes to steps

1. The steps are made from the file when it runs, for the engine in use. The file has no SQL, so a fault in ours is corrected without changing a finished file.
2. These steps run, those of contracting only as rule 59 says. A change that is not listed changes nothing stored:

   | Change              | Expand                                                                                                                                 | Contract                                                      |
   | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
   | Add a collection    | Table, then foreign keys                                                                                                               |                                                               |
   | Add a field         | Column that may be empty, then its default, index and foreign key. Then fill, if there is a fill value (also the `initial` of a state) | As "make required" and "make unique", if it is so             |
   | Add an index        | Index                                                                                                                                  |                                                               |
   | Change a default    | Default                                                                                                                                |                                                               |
   | Raise a `max`       | The column of a `string` gets wider if it has no room for the new `max` (RFC 17 rule 32), and so does that of its folded form          |                                                               |
   | Make required       | Fill, if there is a fill value                                                                                                         | Fill again, count, then `NOT NULL`                            |
   | Make unique         |                                                                                                                                        | Count, then unique index                                      |
   | Make optional       | Column may be empty                                                                                                                    |                                                               |
   | No longer unique    | Unique index goes. A relation gets its ordinary index before that                                                                      |                                                               |
   | Remove a field      | Foreign key goes. The column may be empty (rules 6 and 7)                                                                              | Values in the history, indexes, column                        |
   | Remove a collection | Its foreign keys go                                                                                                                    | Values in the history, table                                  |
   | Add to `takes`      | Count, then write the rows (RFC 40 rule 30)                                                                                            | Work out the rows anew, then count (RFC 40 rule 31)           |
   | Remove from `takes` |                                                                                                                                        | The rows of the entry                                         |
   | Remove an index     |                                                                                                                                        | Index                                                         |
   | Disable a plugin    | Foreign keys of its collections go                                                                                                     |                                                               |
   | Enable it again     | Nothing for the keys                                                                                                                   | Count broken links, then foreign keys. Also what rule 60 says |

3. A default is set in a step of its own, after the column was added. In one step, both databases would write it into every record that exists. For a field whose column has none (RFC 17 rule 9), such as a `string`, there is no step. A record that an older release makes is then empty there, and rule 2 fills it while contracting if there is a fill value.
4. A stricter rule reaches the database only while contracting. On PostgreSQL even a check that is `NOT VALID` refuses each change of an old record, and so would break the old release.
5. A foreign key that the new release does not know goes while expanding. Otherwise a hidden or removed record would keep the new release from deleting what it points to.
6. The old column of a removed required field would refuse every record of the new release, which does not know it. So it may be empty from then on, unless it has a default.
7. The column of a removed `unique` field loses its default, and may be empty. Otherwise the second new record would get the same value as the first.
8. No other table or column is touched, and none is ever renamed.

### What a step may cost

9. On MariaDB each step names its `ALGORITHM` and, where writes go on, `LOCK=NONE`. A server that would do more refuses it, and that gives `migration.too_slow`:

   | Step                                        | MariaDB                                     | PostgreSQL                                                                |
   | ------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------- |
   | Add or drop a column, set or drop a default | `INSTANT`                                   | Instant                                                                   |
   | Make a text column wider                    | `INSTANT`                                   | Instant                                                                   |
   | Add an index                                | `NOCOPY`                                    | `CONCURRENTLY`                                                            |
   | Add a foreign key                           | `NOCOPY`, with `foreign_key_checks=0`       | `NOT VALID`, then `VALIDATE`                                              |
   | Drop an index                               | `NOCOPY`                                    | `CONCURRENTLY`                                                            |
   | Drop a foreign key                          | `INSTANT`                                   | Instant                                                                   |
   | Add a unique key                            | `NOCOPY`                                    | A unique index `CONCURRENTLY`, then `ADD CONSTRAINT … UNIQUE USING INDEX` |
   | Drop a unique key                           | `NOCOPY`                                    | `DROP CONSTRAINT`: instant                                                |
   | Make a column required                      | `INPLACE`: rebuilds the table, writes go on | A check `NOT VALID`, `VALIDATE`, then `SET NOT NULL`                      |
   | Let a column be empty                       | `INPLACE`: the same                         | Instant                                                                   |

10. A rebuild is allowed only for the last two lines. The plan gives it the cost `every-record`.
11. On a Galera cluster, a rebuild, and an index on a table that has records, give `migration.too_slow`. The error names the cluster as the reason.
12. MariaDB does not check old records when it adds a foreign key this way. So the links that point nowhere are counted before and after. If there are any, the key goes again.
13. MariaDB does not drop an index that a foreign key needs. So a new index that serves the key is made first.

### Running

14. `expand` and `contract` use an account that may change tables. It can be another one than that of the app. Its connections go straight to the server: a pooler that shares them between transactions loses their settings, and leaves them on connections that others get. The server gives each connection a number when it opens. If it says another one when it is asked, a program such as PgBouncer stands in between. `expand` and `contract` ask before they change anything, and then warn with `migration.shared_connection` and go on: some of these programs keep one connection for as long as the client stays, and there a run works. With the question of rule 18, a run asks for the number again before each statement. If it is another one than before on the same connection, that program shares it, and the run stops with the same code, as when it lost its lease. What was finished stays, and the next run goes on there. The other way round it proves nothing: with little load, the same connection comes again. On MariaDB only the lowest 4 bytes of the number count, because more do not arrive at the opening. If the server does not answer the question, the run goes on.
15. A run first makes a small table with an index, changes it, and drops it. Its name is `sys_try_` and 10 random hexadecimal digits. A table that was there before is never touched: if the name is taken, the run takes another one. If that is refused, or it does not own a table that it has to change, it gives `migration.not_allowed`. After that and before the lease, it makes `sys_form` with its row (RFC 42 rule 6), and then the three tables of the journal that are missing. If another run makes one at the same moment, PostgreSQL answers with `23505`: that counts as made. A journal without a line counts as none (rule 29), because a run can end before it has the lease.
16. A run has the only lease of the database. It ends 60 seconds after it was last renewed, and is renewed every 15 seconds on a connection of its own. If that connection breaks, it is opened again until the 60 seconds are over. Giving the lease back ends its time and keeps the row, so that `holder` never counts from the beginning again.
17. While another run has the lease, a run gives `migration.running`.
18. Before each step, and before each batch of filling, the run checks that it still has the lease, for at least 30 more seconds. Without it, it stops. It asks this on the connection that then does the step, and the server closes that connection once it was idle for 20 seconds (`idle_session_timeout` and `idle_in_transaction_session_timeout` on PostgreSQL, `wait_timeout` on MariaDB). So a run that slept between the question and the step can no longer do the step when another one has the lease. After a pause, it opens a new connection and asks again.
19. After it took over a lease that had run out, a run waits until the server shows no change of a table that the old one began. After 4 minutes it ends with `migration.blocked`.
20. For each step: write that it started, look what is there, do what is missing, write that it finished. No engine can do all of this at once.
21. A finished step does not run again.
22. An index that PostgreSQL left behind as invalid is dropped before it is built again.
23. A table or column that a step would add, that is there, and for which the journal has no start, gives `migration.unknown_table`. In the first run, all tables are looked for before the first one is made. Tables that no migration needs are not looked at.
24. A step waits 1 second for a table. It is tried 20 times, with a pause of 2 seconds that doubles up to 30. Then it gives `migration.blocked`.
25. A step that keeps nobody waiting, such as building an index on PostgreSQL, is tried once and waits up to 4 minutes.
26. The time limits for statements (RFC 16 rules 27 and 47) do not hold here.
27. A run gives `migration.changed` or `migration.wrong_start` before its first step, as in RFC 18 rules 8 and 9. That also holds when the hash in the journal is in no file, while a file has not run yet.
28. `expand` gives `migration.too_large` before its first step when columns or indexes of earlier migrations, not contracted yet, are what makes it too large. On MariaDB it asks the server for the widths first, because a column can have more room there than the files say (RFC 17 rule 32). If a table would get longer than RFC 17 rule 27 allows by that, or an index longer than 3,072 bytes, it gives the same, also before its first step. The migration is finished by then, and contracting would not help. So its message says that this database was made before texts had four widths, names the table and its texts that are wider there than the files say, and gives two ways out. If the migration ran on no database yet, take its files away, and plan it again with a `text` or a second collection. If it did, make this database anew: the new one has the widths of the files. Its records do not come along.
29. In a database without a journal, with one that has no line, or with one whose first run did not end (rule 61), `expand` creates all tables that `tablesOf` gives for the last model, also those of the framework, such as `sys_member`, and those of its `hidden` collections, these without foreign keys. It writes every migration down as expanded and contracted.
30. A `signal` that is aborted stops the run after the step that is running, and gives back the lease. While records are filled, that is after the batch that is running.

### Filling

31. `database` does not change records itself. `work.fill` gets the workspace, the collection, the field, the value and at most 1,000 IDs, and does them in one transaction. `data` provides it, and `runtime` connects the two.
32. The run walks through the table by workspace and ID, and passes on the records whose field is empty.
33. `work.fill` changes only those that are still empty then.
34. It raises `version` and not `edit_version`. So a person who had the record open can save.
35. It writes the history with the cause `migration`, and asks no permission, hook or guard. How is up to the RFC on writes.

### Two releases

36. A release is the hash of the last migration in its files.
37. Each web and worker process writes a row with it into the shared database when it starts, also for the isolated ones (RFC 35 rule 29), and every 15 seconds after that. The row also says which version of the app it is, the form of the database that it knows (RFC 42), its role, the name of its computer, how many connections it may open and since when it runs ([RFC 63](./0063-tables-that-can-grow.md)). A row that is 60 seconds old counts as gone, and one that stops takes its own away.
38. `fits` first asks for which version of the framework the database is ([RFC 42](./0042-for-which-version-a-database-is.md) rule 9), and then compares a release with it. A migration of its files that was not expanded to the end gives `migration.not_applied`. One in the journal whose contracting began, and which its files do not have, gives
    `migration.release_too_old`. Without the tables of a migration, the answer is `migration.not_applied`.
39. A process writes its row before it asks `fits`, and only if RFC 42 rule 9 does not refuse it: one that is refused has written nothing. `contract` looks at these rows before it writes that it begins, and again after that. So one of the two always sees the other, and a release that is in use is not told to stop.
40. A process asks `fits` again each time it writes its row. If it is too old, or nobody knows for which version the database is, it stops.
    Without the table for it, `announce` and `withdraw` do nothing: then no migration ran yet, and nothing can be contracted.
41. A process never changes the schema.

### Contracting

42. `contract` takes the migrations that were expanded and not contracted, the oldest first.
43. For each, it checks in this order, and stops at the first that fails: a process whose release does not have it (`migration.still_in_use`), less than 24 hours since it was expanded (`migration.too_early`), records that break a
    stricter rule after filling (`migration.records_left`). A release that is in no file counts as one that does not have it.
44. The clock of the database counts for all times.
45. If a check fails and nothing but filling was done, the beginning of rule 39 is taken back, and the older release can still be used. If the run was killed there, `fits` does not count its beginning once no run has the lease.
46. After any other step of contracting, the beginning stays. No older release can start then, and the next run goes on where this one stopped.
47. Steps that make a rule stricter run before those that remove something.
48. If a record breaks a rule between the check and its step, that step is undone, and the run gives `migration.records_left`.
49. `work.forget` removes the values of a field or collection from the history and the trash, before the column or table goes. The run calls it for each workspace that has a row in `sys_record`.
50. The outcome lists the migrations that were contracted, and why the next one was not. It is an error only when there was none.
51. The journal keeps, for each thing removed, what it was, when, and the yes.

### Accounts and text

52. `app` names the account of the app. After a step that makes a table of RFC 17, also `sys_member`, the run gives it the rights to read, add, change and delete there, and no other. **In the four tables of the history it may only read and add:** what happened stays as it was written, also for an error in the app or somebody with its password. That holds only if the migrations have an account of their own.
53. The same account gets the right to read in `sys_form`, `sys_migration`, `sys_migration_lease` and `sys_emptied`, and all four rights in `sys_process`. For the tables of workspaces, RFC 35 rule 40 holds.
54. Without `app`, the run and the app use the same account, and no right is given.
55. If a right cannot be given, the run gives `migration.not_allowed`. A run never creates an account. On MariaDB, the connection that gives rights adds `NO_AUTO_CREATE_USER` to its `sql_mode` before that. Without it, an account that is not there would be created by giving it rights, and without a password.
56. A default that is text is written as in RFC 17 rule 24.
57. Before its first step, a run gives the errors of RFC 18 rules 31 and 32 too.
58. A connection with `foreign_key_checks=0` runs that one step and is then closed. With this setting, a link into nowhere is saved without an error.

### Several migrations at once, and the first run

59. A step of contracting runs only if its result also holds in the model of each later migration whose expanding began. Otherwise it is left out, with its filling and its count, and the journal says that it was. So these are left out:
    - `NOT NULL` for a field that a later one makes optional or removes
    - a unique index that a later one takes back or removes
    - `NOT NULL`, unique indexes and foreign keys of a plugin that a later one disables, and foreign keys of a relation that it removes
    - dropping an index that a later one has again
60. Nothing is lost by that: if a still later migration wants the same again, it has that step itself. Enabling a plugin again has each step of contracting that was left out for it, as in "make required" and "make unique".
61. The first run writes into the journal, before its first table, which migration's model it creates. Until it has ended, the next run goes on with that model, also when the files have a newer migration by then. That one is expanded afterwards.
62. At its end, also when no step was left, a run looks whether `app` has the rights of rules 52 and 53 for each table of RFC 17 in the last expanded model, and gives those that are missing. So an account can be named later. One that was named before keeps its rights, because a release may still use it. The operator takes them away by hand.
63. The name and host in `app` are quoted like every other text or name in SQL (RFC 17 rules 20 and 24). An empty name and `public`, in capital letters too, give `migration.not_allowed` before the first step: also with quotes, `public` means every account of the server. On MariaDB the host is always written, also when it is `%`.
64. On PostgreSQL, a unique field is a constraint (RFC 17). If a run stops between its index and its constraint, the next one takes the valid index that is there and adds the constraint.
65. While contracting, an ordinary index of a relation goes when a new index or unique key serves the relation. When `contract` ends, the tables are those that `tablesOf` gives, whatever way led there. Those of a disabled plugin stay besides. The check of rule 9 for `NOT NULL` is called `sys_ck_<table>_<hash>`, by RFC 17 rules 18 and 19, and goes at the end of its step. On MariaDB, `NO ACTION` and `RESTRICT` are the same foreign key when tables are compared.
66. Every `expand` makes the procedures `sys_add_month` and `sys_empty_month` or brings them to this release, lets the account of the app call them, and nobody else, and makes the months of the history that are missing: the one of now and 6 more ([RFC 63](./0063-tables-that-can-grow.md)). Then it takes away the months that are empty and older than `core.keepHistory`. It looks for a row once more while nobody else has the table, and one with a row stays. If somebody holds the table for too long, the month waits for the next run. A running app makes the missing months too, at its start and each night, through `sys_add_month`. It also empties the old ones, and leaves the empty ones to `expand`. If making them failed, it tries again each hour. Once that has failed for 3 days, or fewer than 3 months are ahead, the log gets the warning `database.few_months` once a day. It says whether another program holds the table or the account lacks a right.
67. A database from before the first release, whose history was made in one piece or in which a table of the framework has not all columns, such as `form` in `sys_access` (RFC 71 rule 37), gets `migration.unknown_version` ([RFC 42](./0042-for-which-version-a-database-is.md)) from `fits`, `expand` and `contract`, and nothing in it changes. It has to be made anew.
68. A restore that was cut off can have brought the journal back, and not what comes behind it. So when a server or a command starts, and `fits` has nothing against it, the tables that the last migration of the release has, with those of hidden plugins and those that a run keeps for itself, are compared with the database. If one is missing, the start ends with `migration.parts_missing`, which says how many places there are and names 20 at most. It looks twice before it says so, because contracting can take something away in between.
    - On PostgreSQL, a dump makes the tables, then the records, then the keys. So primary keys, unique keys and foreign keys are compared by name too, and of the framework's own tables only the primary key. Keys that only the contracting of a known migration adds are left out until it has ended. If the journal has a migration that the release does not know, only tables and primary keys count: a newer release takes keys away while it expands.
    - A missing ordinary index never ends a start: the app is only slower.
    - Nobody can see missing records in this way. On MariaDB, that is a cut inside the last table. The database with the list of companies is not compared yet.
69. **On MariaDB a step writes the whole column anew, also what it does not change.** So everything else is taken from the server, and not from the model: a step that makes a column wider leaves whether it may be empty, because an earlier migration may not be contracted, and one that changes whether it may be empty leaves its width.

## Tables and types

These tables belong to the whole database, so they have no `workspace_id`. On PostgreSQL; MariaDB has the types of RFC 16 rule 38:

```sql
CREATE TABLE "sys_migration" (
  "migration"   varchar(71)  COLLATE "C" NOT NULL, -- the hash of the file
  "part"        varchar(8)   COLLATE "C" NOT NULL, -- 'expand' or 'contract'
  "step"        varchar(190) COLLATE "C" NOT NULL, -- 'begin', 'end', or what it does: 'add-column ticket.due_at'
  "name"        varchar(64)  COLLATE "C" NOT NULL, -- the file
  "change"      jsonb,                             -- for a removal: the change, with its yes
  "started_at"  timestamptz(3) NOT NULL,
  "finished_at" timestamptz(3),
  PRIMARY KEY ("migration", "part", "step")
);
CREATE TABLE "sys_migration_lease" (
  "id"         smallint       NOT NULL PRIMARY KEY, -- always 1
  "holder"     bigint         NOT NULL,             -- one more for each run
  "expires_at" timestamptz(3) NOT NULL
);
CREATE TABLE "sys_process" (
  "id"        uuid           NOT NULL PRIMARY KEY,
  "migration" varchar(71) COLLATE "C" NOT NULL,     -- the release, rule 36
  "seen_at"   timestamptz(3) NOT NULL,
  "release"     varchar(64)  COLLATE "C",           -- the version of the app. A release that does not know this column writes none
  "form"        bigint,                             -- RFC 42: the form of the database that it knows
  "role"        varchar(16)  COLLATE "C",           -- 'web', or 'command' for one that writes while the app runs
  "name"        varchar(190) COLLATE "C",           -- of its computer
  "connections" bigint,                             -- all that it may open at once
  "started_at"  timestamptz(3),
  "settled_at"  timestamptz(3)                      -- RFC 75 rule 16: all that it began before this has ended
);
```

```ts
export interface RecordWork {
  fill(task: FillTask): Promise<void>;
  fold(task: {
    readonly workspaceId: string;
    readonly collection: Ref;
    readonly ids: readonly string[];
  }): Promise<void>; // RFC 28 rule 15
  forget(
    what: { readonly workspaceId: string; readonly collection: Ref; readonly field?: Ref },
    signal: AbortSignal,
  ): Promise<void>; // RFC 25
}
export interface FillTask {
  readonly workspaceId: string;
  readonly collection: Ref;
  readonly field: Ref;
  readonly value: Json;
  readonly ids: readonly string[];
}
export interface RunOptions {
  readonly database: Omit<DatabaseOptions, "keyOf" | "max" | "signal">; // with the account that may change tables
  readonly app?: { readonly user: string; readonly host?: string }; // `host` only on MariaDB, `%` if it is absent
  readonly history: History;
  readonly work?: RecordWork; // without it, a run that has records to fill is refused before its first step
  readonly signal?: AbortSignal;
}
export interface RunResult {
  readonly done: readonly string[]; // the names of the files
  readonly stopped?: MigrationProblem;
}
export function expand(options: RunOptions): Promise<Outcome<RunResult>>;
export function contract(options: RunOptions): Promise<Outcome<RunResult>>;
export function fits(database: Database, history: History): Promise<MigrationProblem | undefined>;
/** RFC 26 rules 33 to 35. `kept` are the tables that were made by hand. */
export function resetDatabase(options: {
  readonly database: Omit<DatabaseOptions, "keyOf" | "max">;
  readonly signal?: AbortSignal;
}): Promise<
  | { readonly removed: readonly string[]; readonly kept: readonly string[] }
  | { readonly problem: { readonly code: "cli.busy" | "cli.table_in_use"; readonly tables: readonly string[] } }
>;
export function announce(database: Database, history: History, processId: string): Promise<void>; // the row of rule 37
export function withdraw(database: Database, processId: string): Promise<void>;
```

`History` and `MigrationProblem` are those of RFC 18, `Ref` that of RFC 13, `Json` that of RFC 8, `Database` and `DatabaseOptions` those of RFC 16. `fits` and the rows of `sys_process` belong to no workspace, so they use the pool inside `database` and not a `Session`.

```
packages/core/database/src/
  run/  run.ts  steps.ts  journal.ts  lease.ts  contract.ts  fits.ts
```

## Errors

| Code                          | When                    | What the person can do                                                                                      |
| ----------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `migration.too_large`         | Rule 28, RFC 18 rule 22 | Contract first. Or remove now, and add in a later migration. If old columns are too wide: what rule 28 says |
| `migration.wrong_start`       | Rule 27, RFC 18 rule 8  | Take one of the two files away and plan again                                                               |
| `migration.changed`           | Rule 27, RFC 18 rule 9  | Bring the file back from Git, or plan and finish again                                                      |
| `migration.not_allowed`       | Rules 15, 55 and 63     | Use an account that may change tables                                                                       |
| `migration.running`           | Rule 17                 | Wait for the other run                                                                                      |
| `migration.lost_lease`        | Rule 18                 | Start again. It goes on where it stopped                                                                    |
| `migration.shared_connection` | Rule 14                 | Give the address of the server itself for this command                                                      |
| `migration.unknown_table`     | Rule 23                 | Rename that table, or the collection                                                                        |
| `migration.too_slow`          | Rules 9 and 11          | On a cluster: wait for a version that can do it. Otherwise report it: a fault in ours                       |
| `migration.blocked`           | Rules 19, 24 and 25     | Find the long transaction, or wait until the change of an older run has ended, and start again              |
| `migration.not_applied`       | Rule 38                 | Expand                                                                                                      |
| `migration.parts_missing`     | Rule 68                 | Bring back the whole backup                                                                                 |
| `migration.release_too_old`   | Rule 38                 | Start a newer release, or go back to a backup                                                               |
| `migration.still_in_use`      | Rule 43                 | Stop the processes of the release that it names                                                             |
| `migration.too_early`         | Rule 43                 | Wait until the time that it names                                                                           |
| `migration.records_left`      | Rules 12, 43 and 48     | Correct these records. It gives their number, and workspace and ID of 20 at most                            |

A lost connection gives the error of RFC 16. After it, the run can be started again.

## Security and tenancy

- **Who may do this:** whoever has the account that may change tables. There is no sign-in.
- **The app keeps the weaker account.** A fault in a web process then cannot drop a table, and row-level security (TEN-12) could hold for it, because it owns none.
- **Workspaces:** filling works for one workspace at a time (rule 31). `migration.records_left` shows IDs and no content.
- **A plugin that comes back** has no foreign keys until contracting. Until then only the code keeps its links inside the workspace. Keys that hold earlier would keep the older release from deleting what a hidden record points to.
- **Killed, repeated, twice at once:** rules 16 to 23.

## What we did not choose, and why

| Alternative                               | Why not                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| The hash of the model as the release      | A model that goes back to an earlier one has the same hash                                  |
| A number for each step                    | An update of the framework between two runs could number them differently                   |
| A lock of the database instead of a lease | `GET_LOCK` does not work on Galera                                                          |
| Never `NOT NULL` on MariaDB               | No rebuild at all. But then the database would not refuse a ticket without a team (S-027.3) |

## How to test it

| Rules     | Test                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 to 13   | Each line on both databases, with records. The tables at the end equal those that `tablesOf` gives for the new model, except for what was not contracted                                                                                                                                                                                                                                            |
| 2, 9, 69  | A `max` goes from 60 to 200 while the release before reads and changes the same records: it hears nothing of it (RFC 16 rule 91). Then the longest text is saved, also in its folded form. The same with a field that became required and is not contracted: the release before still saves it empty                                                                                                |
| 4 to 7    | The old and the new release write in turn after expanding: a removed required field, a unique one with a default, a relation, a removed collection                                                                                                                                                                                                                                                  |
| 16 to 22  | All connections of a run are cut at once before, in and after each step, and it gets no new one. The end equals a run without a stop. A real process is killed in a container on each engine: while an index is built, between two batches of filling, and between two removals                                                                                                                     |
| 23        | A table `note` made by hand: before the first run, and before a later one                                                                                                                                                                                                                                                                                                                           |
| 24        | A transaction holds `ticket` for the whole test. Other reads wait 1 second at most for each try                                                                                                                                                                                                                                                                                                     |
| 29        | A new database while a plugin is disabled. The plugin comes back later                                                                                                                                                                                                                                                                                                                              |
| 31 to 35  | 2,500 records in two workspaces, with a locked one, and one that a person has open                                                                                                                                                                                                                                                                                                                  |
| 38 to 40  | Three releases against three states of the database. A process that starts while contracting begins                                                                                                                                                                                                                                                                                                 |
| 43 to 51  | Each check alone, and two migrations of which only the older can go. A run that stops after its first `NOT NULL`: the older release does not start, and the next run ends it                                                                                                                                                                                                                        |
| 52 to 55  | With the account of the app, on both: each of the four rights works in a new table, and changing or dropping it is refused                                                                                                                                                                                                                                                                          |
| 56, 58    | The defaults of RFC 17 rule 24, for a new field and a changed default. After a foreign key was added, no connection has the setting                                                                                                                                                                                                                                                                 |
| 59, 60    | Two migrations are expanded, then both contracted: required, then optional, with and without a record that has a gap; required, then removed; unique, then not; an index removed, then added; a plugin enabled, then disabled. After each contracting, the newer release saves what its model allows. At the end the tables equal those of the last model. A third one that makes it required again |
| 2, 61     | A new `state` field: after expanding, each old record has its `initial`. A first run that is killed after each table, and goes on with one more migration in the files                                                                                                                                                                                                                              |
| 9, 64, 65 | A field becomes unique, then not, then is removed. A relation gets a listed index. A run that is killed between index and constraint. Each time the tables equal those of `tablesOf`                                                                                                                                                                                                                |
| 62, 63    | `app` names another account a day later: it can read every table. An account called `o'brien`, and one with `"` in it. On MariaDB, a name that is not there, and a known name with a host that is not there, given by an account that may create some: `migration.not_allowed`, and no new account                                                                                                  |

**Tried so far,** on small tables without load: the steps of rule 9 on MariaDB 11.8 with the method named, and rules 6 and 7 there; on PostgreSQL 16 or its build for Node.js rules 3, 4 and 22, and foreign keys and checks.
On PostgreSQL 16 and MariaDB 11.8, rule 18: a run that slept for 21 to 45 seconds between the question and the step changed nothing, 6 of 6 times on each.
**Not tried:** any step while others write, Galera, rule 18 on MariaDB 12.3, and rules 25 and 52 to 55.

## Left out

- Fields that a plugin adds to a collection of another owner (FND-13).
- Many databases in one run (OPS-10), and what a release does when only the database of one workspace does not fit.
- A new index or a rebuild on a Galera cluster.
- Changes of the framework's own tables between two of its versions. This needs an answer before the first release.
- The commands, and what they show while a run goes on.
- What an older release does with an option, a state or a field that it does not know (S-027.2, with `migration.unknown_state`), and that a stricter rule is checked only for the fields that a change writes. That is part of the RFCs on
  reads and writes.
