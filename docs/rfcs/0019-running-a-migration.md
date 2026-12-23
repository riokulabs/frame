# RFC 19: Running a migration

Status: draft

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
2. These steps run. A change that is not listed changes nothing stored:

   | Change              | Expand                                                                | Contract                                          |
   | ------------------- | --------------------------------------------------------------------- | ------------------------------------------------- |
   | Add a collection    | Table, then foreign keys                                              |                                                   |
   | Add a field         | Column that may be empty, then its default, index and foreign key     | As "make required" and "make unique", if it is so |
   | Add an index        | Index                                                                 |                                                   |
   | Change a default    | Default                                                               |                                                   |
   | Make required       | Fill, if there is a fill value                                        | Fill again, count, then `NOT NULL`                |
   | Make unique         |                                                                       | Count, then unique index                          |
   | Make optional       | Column may be empty                                                   |                                                   |
   | No longer unique    | Unique index goes. A relation gets its ordinary index before that     |                                                   |
   | Remove a field      | Foreign key goes. The column may be empty, or gets a default (rule 6) | Values in the history, indexes, column            |
   | Remove a collection | Its foreign keys go                                                   | Values in the history, table                      |
   | Remove an index     |                                                                       | Index                                             |
   | Disable a plugin    | Foreign keys of its collections go                                    |                                                   |
   | Enable it again     | Nothing for the keys                                                  | Count broken links, then foreign keys             |

3. A default is set in a step of its own, after the column was added. In one step, both databases would write it into every record that exists.
4. A stricter rule reaches the database only while contracting. On PostgreSQL even a check that is `NOT VALID` refuses each change of an old record, and so would break the old release.
5. A foreign key that the new release does not know goes while expanding. Otherwise a hidden or removed record would keep the new release from deleting what it points to.
6. The old column of a removed required field would refuse every record of the new release, which does not know it. On PostgreSQL it may be empty from then on. On MariaDB it gets a default, or, if it is unique, may be empty.
7. No other table or column is touched, and none is ever renamed.

### What a step may cost

8. On MariaDB each step names its `ALGORITHM` and, where writes go on, `LOCK=NONE`. A server that would do more refuses it, and that gives `migration.too_slow`:

   | Step                                        | MariaDB                                     | PostgreSQL                                           |
   | ------------------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
   | Add or drop a column, set or drop a default | `INSTANT`                                   | Instant                                              |
   | Add an index                                | `NOCOPY`                                    | `CONCURRENTLY`                                       |
   | Add a foreign key                           | `NOCOPY`, with `foreign_key_checks=0`       | `NOT VALID`, then `VALIDATE`                         |
   | Make a column required                      | `INPLACE`: rebuilds the table, writes go on | A check `NOT VALID`, `VALIDATE`, then `SET NOT NULL` |
   | Let a column be empty                       | `INPLACE`: the same                         | Instant                                              |

9. A rebuild is allowed only for the last two lines. The plan gives it the cost `every-record`.
10. On a Galera cluster, a rebuild, and an index on a table that has records, give `migration.too_slow`. The error names the cluster as the reason.
11. MariaDB does not check old records when it adds a foreign key this way. So the links that point nowhere are counted before and after. If there are any, the key goes again.
12. MariaDB does not drop an index that a foreign key needs. So a new index that serves the key is made first.

### Running

13. `expand` and `contract` use an account that may change tables. It can be another one than that of the app. Its connections go straight to the server: a pooler that shares them between transactions loses their settings.
14. A run first makes a small table with an index, changes it, and drops it. If that is refused, or it does not own a table that it has to change, it gives `migration.not_allowed`.
15. A run has the only lease of the database. It ends 60 seconds after it was last renewed, and is renewed every 15 seconds on a connection of its own.
16. While another run has the lease, a run gives `migration.running`.
17. Before each step, and before each batch of filling, the run checks that it still has the lease. Without it, it stops.
18. After it took over a lease that had run out, a run waits until the server shows no change of a table that the old one began.
19. For each step: write that it started, look what is there, do what is missing, write that it finished. No engine can do all of this at once.
20. A finished step does not run again.
21. An index that PostgreSQL left behind as invalid is dropped before it is built again.
22. A table or column that a step would add, that is there, and for which the journal has no start, gives `migration.unknown_table`. Tables that no migration needs are not looked at.
23. A step waits 3 seconds for a table. It is tried 10 times, with a pause of 1 second that doubles up to 30. Then it gives `migration.blocked`.
24. Building an index on PostgreSQL is tried once and waits up to 4 minutes, because others go on while it waits.
25. The time limit for statements (RFC 16 rule 27) does not hold here.
26. A run gives `migration.changed` or `migration.wrong_start` before its first step, as in RFC 18 rules 8 and 9. That also holds when the hash in the journal is in no file, while a file has not run yet.
27. `expand` gives the same before its first step when columns of earlier migrations, not contracted yet, are what makes it too large.
28. In a database without a journal, `expand` creates the tables of the last model, and writes every migration down as expanded and contracted.
29. A `signal` that is aborted stops the run after the step that is running, and gives back the lease.

### Filling

30. `database` does not change records itself. `work.fill` gets the workspace, the collection, the field, the value and at most 1,000 IDs, and does them in one transaction. `data` provides it, and `runtime` connects the two.
31. The run walks through the table by workspace and ID, and passes on the records whose field is empty.
32. `work.fill` changes only those that are still empty then.
33. It raises `version` and not `edit_version`. So a person who had the record open can save.
34. It writes the history with the cause `migration`, and asks no permission, hook or guard. How is up to the RFC on writes.

### Two releases

35. A release is the hash of the last migration in its files.
36. Each web and worker process writes a row with it when it starts, and every 15 seconds after that. A row that is 60 seconds old counts as gone, and one that stops takes its own away.
37. `fits` compares a release with the database. A migration of its files that was not expanded to the end gives `migration.not_applied`. One in the journal whose contracting began, and which its files do not have, gives
    `migration.release_too_old`.
38. A process writes its row before it asks `fits`. `contract` writes that it begins before it looks at these rows. So one of the two always sees the other.
39. A process asks `fits` again each time it writes its row. If it is too old, it stops.
40. A process never changes the schema.

### Contracting

41. `contract` takes the migrations that were expanded and not contracted, the oldest first.
42. For each, it checks in this order, and stops at the first that fails: a process whose release does not have it (`migration.still_in_use`), less than 24 hours since it was expanded (`migration.too_early`), records that break a
    stricter rule after filling (`migration.records_left`). A release that is in no file counts as one that does not have it.
43. The clock of the database counts for all times.
44. If a check fails, the beginning of rule 38 is taken back, and the migration can still be used by the older release.
45. Steps that make a rule stricter run before those that remove something.
46. If a record breaks a rule between the check and its step, that step is undone, and the run gives `migration.records_left`.
47. `work.forget` removes the values of a field or collection from the history, before the column or table goes.
48. The outcome lists the migrations that were contracted, and why the next one was not. It is an error only when there was none.
49. The journal keeps, for each thing removed, what it was, when, and the yes.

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
  "migration" varchar(71) COLLATE "C" NOT NULL,     -- the release, rule 35
  "seen_at"   timestamptz(3) NOT NULL
);
```

```ts
export interface RecordWork {
  fill(task: FillTask): Promise<void>;
  forget(what: { readonly collection: Ref; readonly field?: Ref }, signal: AbortSignal): Promise<void>;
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
  readonly history: History;
  readonly work: RecordWork;
  readonly signal?: AbortSignal;
}
export interface RunResult {
  readonly done: readonly string[]; // the names of the files
  readonly stopped?: MigrationProblem;
}
export function expand(options: RunOptions): Promise<Outcome<RunResult>>;
export function contract(options: RunOptions): Promise<Outcome<RunResult>>;
export function fits(database: Database, history: History): Promise<MigrationProblem | undefined>;
```

`History` and `MigrationProblem` are those of RFC 18, `Ref` that of RFC 13, `Json` that of RFC 8, `Database` and `DatabaseOptions` those of RFC 16. `fits` and the rows of `sys_process` belong to no workspace, so they use the pool inside `database` and not a `Session`.

```
packages/core/database/src/
  run/  run.ts  steps.ts  journal.ts  lease.ts  contract.ts  fits.ts
```

## Errors

| Code                        | When                    | What the person can do                                                                |
| --------------------------- | ----------------------- | ------------------------------------------------------------------------------------- |
| `migration.too_large`       | Rule 27, RFC 18 rule 22 | Contract first. Or remove now, and add in a later migration                           |
| `migration.wrong_start`     | Rule 26, RFC 18 rule 8  | Take one of the two files away and plan again                                         |
| `migration.changed`         | Rule 26, RFC 18 rule 9  | Bring the file back from Git, or plan and finish again                                |
| `migration.not_allowed`     | Rule 14                 | Use an account that may change tables                                                 |
| `migration.running`         | Rule 16                 | Wait for the other run                                                                |
| `migration.lost_lease`      | Rule 17                 | Start again. It goes on where it stopped                                              |
| `migration.unknown_table`   | Rule 22                 | Rename that table, or the collection                                                  |
| `migration.too_slow`        | Rules 8 and 10          | On a cluster: wait for a version that can do it. Otherwise report it: a fault in ours |
| `migration.blocked`         | Rules 23 and 24         | Find the long transaction, and start again                                            |
| `migration.not_applied`     | Rule 37                 | Expand                                                                                |
| `migration.release_too_old` | Rule 37                 | Start a newer release, or go back to a backup                                         |
| `migration.still_in_use`    | Rule 42                 | Stop the processes of the release that it names                                       |
| `migration.too_early`       | Rule 42                 | Wait until the time that it names                                                     |
| `migration.records_left`    | Rules 11, 42 and 46     | Correct these records. It gives their number, and workspace and ID of 20 at most      |

A lost connection gives the error of RFC 16. After it, the run can be started again.

## Security and tenancy

- **Who may do this:** whoever has the account that may change tables. There is no sign-in.
- **The app keeps the weaker account.** A fault in a web process then cannot drop a table.
- **Workspaces:** filling works for one workspace at a time (rule 30). `migration.records_left` shows IDs and no content.
- **Killed, repeated, twice at once:** rules 15 to 22.

## What we did not choose, and why

| Alternative                               | Why not                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| The hash of the model as the release      | A model that goes back to an earlier one has the same hash                                  |
| A number for each step                    | An update of the framework between two runs could number them differently                   |
| A lock of the database instead of a lease | `GET_LOCK` does not work on Galera                                                          |
| Never `NOT NULL` on MariaDB               | No rebuild at all. But then the database would not refuse a ticket without a team (S-027.3) |

## How to test it

| Rules    | Test                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 to 12  | Each line on both databases, with records. The tables at the end equal those that `tablesOf` gives for the new model, except for what was not contracted |
| 4 to 6   | The old and the new release write in turn after expanding: a removed required field, a unique one, a relation, a removed collection                      |
| 15 to 21 | A run is killed before, in and after each step, in a container. The end equals a run without a stop                                                      |
| 22       | A table `note` made by hand: before the first run, and before a later one                                                                                |
| 23       | A transaction holds `ticket` for the whole test. Other reads wait 3 seconds at most                                                                      |
| 30 to 34 | 2,500 records in two workspaces, with a locked one, and one that a person has open                                                                       |
| 37 to 39 | Three releases against three states of the database. A process that starts while contracting begins                                                      |
| 42 to 49 | Each check alone, and two migrations of which only the older can go                                                                                      |

**Tried so far,** on small tables without load: the steps of rule 8 on MariaDB 11.8 with the method named, except dropping a foreign key; on PostgreSQL 16 or its build for Node.js rules 3, 4 and 21, and foreign keys and checks.
**Not tried:** any step while others write, Galera, and rules 6 and 24.

## Open questions

- **Rule 8, last line.** Letting a required column be empty rebuilds the table on MariaDB, and that has to happen while expanding, because the new release writes empty values from its start. The alternative is to refuse this change
  on MariaDB. Proposal: allow it.
- **Rule 24** differs from S-027.1, where every step gives up after 3 seconds. Proposal: the spec speaks of steps that hold up others.

## Left out

- Fields that a plugin adds to a collection of another owner (FND-13).
- Many databases in one run (OPS-10), and what a release does when only the database of one workspace does not fit.
- A new index or a rebuild on a Galera cluster.
- Changes of the framework's own tables between two of its versions. This needs an answer before the first release.
- Changing a type, and upgrades with code (S-023).
- The commands, and what they show while a run goes on.
- What an older release does with an option, a state or a field that it does not know (S-027.2, with `migration.unknown_state`), and that a stricter rule is checked only for the fields that a change writes. That is part of the RFCs on
  reads and writes.

## Changes

None.
