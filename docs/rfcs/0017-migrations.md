# RFC 17: Migrations

Status: draft

Stories: S-023.1 to S-023.3, S-027.1 to S-027.3, without the fields that a plugin adds to a collection of another owner

Decisions used: DAT-02, DAT-05, DAT-15, DAT-27, DAT-45, FND-02, FND-14, OPS-01, OPS-11, OPS-13, EVO-08, CON-16

Decisions added or changed: none

## Summary

A migration is a file in the app. It lists what changes between two models (RFC 13) by ID, and holds no SQL. `planMigration` writes it without a database, and `finishMigration` closes it once each loss has a yes. `expand` and
`contract` turn the list into steps for the engine in use, and write down each step before and after it runs. So a run that was killed goes on where it stopped.

## Example

The next release adds `dueAt` to `ticket`, renames `subject` to `title`, makes `team` required and removes `resolution`:

```ts
const planned = await planMigration("/srv/helpdesk", model);
// changes: add dueAt, rename subject, require team, remove resolution
await finishMigration("/srv/helpdesk", { slug: "due-dates" });
// migration.confirm_loss: app, ticket, resolution
await planMigration("/srv/helpdesk", model, { confirm: [{ collection: ticket, field: resolution, change: "remove" }] });
await finishMigration("/srv/helpdesk", { slug: "due-dates" }); // migrations/20261222103000-due-dates.json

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

### The files

1. A finished migration is `migrations/<UTC time>-<slug>.json` in the folder of the app. The time has 14 digits. The slug has 1 to 40 small letters, digits and hyphens.
2. The unfinished one is `migrations/next.json`. So there is one at most.
3. A file holds `format`, which is 1, `after`, `changes`, `model`, `hidden`, and once it is finished `hash`, in this order. It is written as in RFC 15 rules 8 to 11.
4. `after` is the `hash` of the migration before it, and `null` for the first. The order of the migrations follows from it, never from the names of the files.
5. `model` is the whole model after the migration. `hidden` holds the collections of disabled plugins, as they were last stored.
6. `hash` is made as in RFC 13 rule 31 from the content without `hash`.
7. A file is written beside its place and then renamed. After a crash there is the old one or the new one.
8. Two files with the same `after` give `migration.wrong_start`, which names both. So does an `after` that no file has.
9. A finished file whose content does not fit its `hash` gives `migration.changed`.

### Planning

10. `planMigration` compares the model with the `model` of the last finished migration, by owner and ID. No database is asked.
11. Every difference between the two is in `changes`. Applying these to the old model gives the new one.
12. A difference that the limits of S-023 do not allow gives `migration.unsupported_change`, with all of them at once.
13. Each change names the owner, collection, field, state, option or index, the part in which it runs, and its cost for each engine: `nothing`, `instant`, `every-record` or `removes`.
14. A name that another ID had in any earlier migration gives `migration.name_in_use`. That holds for collections, fields and the ID of what was removed.
15. A new plan replaces `next.json`. The yeses and fill values in it are kept for the changes that are still the same.
16. Without a difference, `next.json` is removed.
17. A plugin that is not in the model any more moves its collections from `model` to `hidden`. That is one change for each collection, and no loss.
18. A plugin that comes back is compared with `hidden`.
19. `storedNames(history)` gives the name that a collection or field had in the migration that added it. RFC 16 rule 45 uses it.
20. A new `state` field counts as required, with its `initial` as fill value.
21. A new `number` field in a collection that exists gives `migration.unsupported_change`: nobody has said in which order the old records get their numbers.
22. Until contracting, the old columns stand beside the new ones. If the two together pass the sizes of RFC 13 rules 51 and 52, planning gives `migration.too_large`.

### Finishing and checking

23. `finishMigration` gives `migration.confirm_loss` for each change that loses data and has no yes. Which these are is in S-023.3.
24. A yes for a removed collection covers its fields.
25. A yes for a change that is not in the plan gives `migration.unknown_change`.
26. A fill value that S-023 does not allow gives `migration.invalid_fill`.
27. `checkHistory` gives `migration.unfinished` when `next.json` is there, and `migration.missing` when it is not and the model differs from the last finished one. It also gives the problems of rules 8 and 9.

### From changes to steps

28. The steps are made from the file when it runs, for the engine in use. The file has no SQL, so a fault in ours is corrected without changing a finished file.
29. These steps run. A change that is not listed changes nothing stored:

    | Change              | Expand                                                                 | Contract                                          |
    | ------------------- | ---------------------------------------------------------------------- | ------------------------------------------------- |
    | Add a collection    | Table, then foreign keys                                               |                                                   |
    | Add a field         | Column that may be empty, then its default, index and foreign key      | As "make required" and "make unique", if it is so |
    | Add an index        | Index                                                                  |                                                   |
    | Change a default    | Default                                                                |                                                   |
    | Make required       | Fill, if there is a fill value                                         | Fill again, count, then `NOT NULL`                |
    | Make unique         |                                                                        | Count, then unique index                          |
    | Make optional       | Column may be empty                                                    |                                                   |
    | No longer unique    | Unique index goes. A relation gets its ordinary index before that      |                                                   |
    | Remove a field      | Foreign key goes. The column may be empty, or gets a default (rule 33) | Values in the history, indexes, column            |
    | Remove a collection | Its foreign keys go                                                    | Values in the history, table                      |
    | Remove an index     |                                                                        | Index                                             |
    | Disable a plugin    | Foreign keys of its collections go                                     |                                                   |
    | Enable it again     | Nothing for the keys                                                   | Count broken links, then foreign keys             |

30. A default is set in a step of its own, after the column was added. In one step, both databases would write it into every record that exists.
31. A stricter rule reaches the database only while contracting. On PostgreSQL even a check that is `NOT VALID` refuses each change of an old record, and so would break the old release.
32. A foreign key that the new release does not know goes while expanding. Otherwise a hidden or removed record would keep the new release from deleting what it points to.
33. The old column of a removed required field would refuse every record of the new release, which does not know it. On PostgreSQL it may be empty from then on. On MariaDB it gets a default, or, if it is unique, may be empty.
34. No other table or column is touched, and none is ever renamed.

### What a step may cost

35. On MariaDB each step names its `ALGORITHM` and, where writes go on, `LOCK=NONE`. A server that would do more refuses it, and that gives `migration.too_slow`:

    | Step                                        | MariaDB                                     | PostgreSQL                                           |
    | ------------------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
    | Add or drop a column, set or drop a default | `INSTANT`                                   | Instant                                              |
    | Add an index                                | `NOCOPY`                                    | `CONCURRENTLY`                                       |
    | Add a foreign key                           | `NOCOPY`, with `foreign_key_checks=0`       | `NOT VALID`, then `VALIDATE`                         |
    | Make a column required                      | `INPLACE`: rebuilds the table, writes go on | A check `NOT VALID`, `VALIDATE`, then `SET NOT NULL` |
    | Let a column be empty                       | `INPLACE`: the same                         | Instant                                              |

36. A rebuild is allowed only for the last two lines. The plan gives it the cost `every-record`.
37. On a Galera cluster, a rebuild, and an index on a table that has records, give `migration.too_slow`. The error names the cluster as the reason.
38. MariaDB does not check old records when it adds a foreign key this way. So the links that point nowhere are counted before and after. If there are any, the key goes again.
39. MariaDB does not drop an index that a foreign key needs. So a new index that serves the key is made first.

### Running

40. `expand` and `contract` use an account that may change tables. It can be another one than that of the app. Its connections go straight to the server: a pooler that shares them between transactions loses their settings.
41. A run first makes a small table with an index, changes it, and drops it. If that is refused, or it does not own a table that it has to change, it gives `migration.not_allowed`.
42. A run has the only lease of the database. It ends 60 seconds after it was last renewed, and is renewed every 15 seconds on a connection of its own.
43. While another run has the lease, a run gives `migration.running`.
44. Before each step, and before each batch of filling, the run checks that it still has the lease. Without it, it stops.
45. After it took over a lease that had run out, a run waits until the server shows no change of a table that the old one began.
46. For each step: write that it started, look what is there, do what is missing, write that it finished. No engine can do all of this at once.
47. A finished step does not run again.
48. An index that PostgreSQL left behind as invalid is dropped before it is built again.
49. A table or column that a step would add, that is there, and for which the journal has no start, gives `migration.unknown_table`. Tables that no migration needs are not looked at.
50. A step waits 3 seconds for a table. It is tried 10 times, with a pause of 1 second that doubles up to 30. Then it gives `migration.blocked`.
51. Building an index on PostgreSQL is tried once and waits up to 4 minutes, because others go on while it waits.
52. The time limit for statements (RFC 16 rule 27) does not hold here.
53. A run gives `migration.changed` or `migration.wrong_start` before its first step, as in rules 8 and 9. That also holds when the hash in the journal is in no file, while a file has not run yet.
54. `expand` gives the same before its first step when columns of earlier migrations, not contracted yet, are what makes it too large.
55. In a database without a journal, `expand` creates the tables of the last model, and writes every migration down as expanded and contracted.
56. A `signal` that is aborted stops the run after the step that is running, and gives back the lease.

### Filling

57. `database` does not change records itself. `work.fill` gets the workspace, the collection, the field, the value and at most 1,000 IDs, and does them in one transaction. `data` provides it, and `runtime` connects the two.
58. The run walks through the table by workspace and ID, and passes on the records whose field is empty.
59. `work.fill` changes only those that are still empty then.
60. It raises `version` and not `edit_version`. So a person who had the record open can save.
61. It writes the history with the cause `migration`, and asks no permission, hook or guard. How is up to the RFC on writes.

### Two releases

62. A release is the hash of the last migration in its files.
63. Each web and worker process writes a row with it when it starts, and every 15 seconds after that. A row that is 60 seconds old counts as gone, and one that stops takes its own away.
64. `fits` compares a release with the database. A migration of its files that was not expanded to the end gives `migration.not_applied`. One in the journal whose contracting began, and which its files do not have, gives
    `migration.release_too_old`.
65. A process writes its row before it asks `fits`. `contract` writes that it begins before it looks at these rows. So one of the two always sees the other.
66. A process asks `fits` again each time it writes its row. If it is too old, it stops.
67. A process never changes the schema.

### Contracting

68. `contract` takes the migrations that were expanded and not contracted, the oldest first.
69. For each, it checks in this order, and stops at the first that fails: a process whose release does not have it (`migration.still_in_use`), less than 24 hours since it was expanded (`migration.too_early`), records that break a
    stricter rule after filling (`migration.records_left`). A release that is in no file counts as one that does not have it.
70. The clock of the database counts for all times.
71. If a check fails, the beginning of rule 65 is taken back, and the migration can still be used by the older release.
72. Steps that make a rule stricter run before those that remove something.
73. If a record breaks a rule between the check and its step, that step is undone, and the run gives `migration.records_left`.
74. `work.forget` removes the values of a field or collection from the history, before the column or table goes.
75. The outcome lists the migrations that were contracted, and why the next one was not. It is an error only when there was none.
76. The journal keeps, for each thing removed, what it was, when, and the yes.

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
  "migration" varchar(71) COLLATE "C" NOT NULL,     -- the release, rule 62
  "seen_at"   timestamptz(3) NOT NULL
);
```

```ts
export type Cost = "nothing" | "instant" | "every-record" | "removes";
export type ChangeKind = "add" | "rename" | "remove" | "require" | "default" | "limit" | "rule" | "hide" | "show";
export interface ChangeRef {
  readonly collection: Ref;
  readonly field?: Ref;
  readonly part?: string; // a state, an option, the columns of an index, or the key of a rule such as "onDelete"
  readonly change: ChangeKind;
}
export interface Change extends ChangeRef {
  readonly from?: Json;
  readonly to?: Json;
  readonly runs: readonly ("expand" | "contract")[];
  readonly cost: Readonly<Record<Engine, Cost>>;
  readonly loss: boolean;
  readonly confirmed?: true;
  readonly fill?: Json;
}
export interface Migration {
  readonly format: 1;
  readonly after: string | null;
  readonly changes: readonly Change[];
  readonly model: Model;
  readonly hidden: readonly Collection[];
  readonly hash?: string;
}
export interface History {
  readonly finished: readonly { readonly name: string; readonly migration: Migration }[]; // in their order
  readonly next?: Migration;
}
export interface Answers {
  readonly confirm?: readonly ChangeRef[];
  readonly fill?: readonly { readonly collection: Ref; readonly field: Ref; readonly value: Json }[];
}
export type Outcome<T> =
  ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly MigrationProblem[] };

export function readHistory(folder: string): Promise<Outcome<{ readonly history: History }>>;
export function planMigration(
  folder: string,
  model: Model,
  answers?: Answers,
): Promise<Outcome<{ readonly migration?: Migration }>>;
export function finishMigration(
  folder: string,
  options: { readonly slug: string },
): Promise<Outcome<{ readonly file: string }>>;
export function checkHistory(folder: string, model: Model): Promise<readonly MigrationProblem[]>;
export function storedNames(history: History): StoredNames;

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
  readonly database: Omit<DatabaseOptions, "tables" | "max" | "signal">; // with the account that may change tables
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

`MigrationProblem` has `code`, `message`, `where` and `fix`, as in RFC 13. `fits` and the rows of `sys_process` belong to no workspace, so they use the pool inside `database` and not a `Session`.

```
packages/core/database/src/
  plan/  plan.ts  history.ts  compare.ts  losses.ts  cost.ts
  run/   run.ts   steps.ts  journal.ts  lease.ts  contract.ts  fits.ts
```

## Errors

| Code                           | When                | What the person can do                                                                |
| ------------------------------ | ------------------- | ------------------------------------------------------------------------------------- |
| `migration.unsupported_change` | Rules 12 and 21     | Take the change back, or add a new field                                              |
| `migration.too_large`          | Rules 22 and 54     | Contract first. Or remove now, and add in a later migration                           |
| `migration.name_in_use`        | Rule 14             | Choose another name. It says who had it                                               |
| `migration.confirm_loss`       | Rule 23             | Say yes to this change, or take it back                                               |
| `migration.unknown_change`     | Rule 25             | Say yes to one of the changes that it lists                                           |
| `migration.invalid_fill`       | Rule 26             | Give a value that the field allows, or none                                           |
| `migration.unfinished`         | Rule 27             | Finish it                                                                             |
| `migration.missing`            | Rule 27             | Plan and finish                                                                       |
| `migration.wrong_start`        | Rules 8 and 53      | Take one of the two files away and plan again                                         |
| `migration.changed`            | Rules 9 and 53      | Bring the file back from Git, or plan and finish again                                |
| `migration.not_allowed`        | Rule 41             | Use an account that may change tables                                                 |
| `migration.running`            | Rule 43             | Wait for the other run                                                                |
| `migration.lost_lease`         | Rule 44             | Start again. It goes on where it stopped                                              |
| `migration.unknown_table`      | Rule 49             | Rename that table, or the collection                                                  |
| `migration.too_slow`           | Rules 35 and 37     | On a cluster: wait for a version that can do it. Otherwise report it: a fault in ours |
| `migration.blocked`            | Rules 50 and 51     | Find the long transaction, and start again                                            |
| `migration.not_applied`        | Rule 64             | Expand                                                                                |
| `migration.release_too_old`    | Rule 64             | Start a newer release, or go back to a backup                                         |
| `migration.still_in_use`       | Rule 69             | Stop the processes of the release that it names                                       |
| `migration.too_early`          | Rule 69             | Wait until the time that it names                                                     |
| `migration.records_left`       | Rules 38, 69 and 73 | Correct these records. It gives their number, and workspace and ID of 20 at most      |

A lost connection gives the error of RFC 16. After it, the run can be started again.

## Security and tenancy

- **Who may plan:** whoever can change the files of the app. **Who may run:** whoever has the account that may change tables. There is no sign-in.
- **The app keeps the weaker account.** A fault in a web process then cannot drop a table.
- **A plugin** brings a model, never SQL. What it removes needs the yes of the app developer.
- **Workspaces:** filling works for one workspace at a time (rule 57). `migration.records_left` shows IDs and no content.
- **Text of a plugin** in a plan follows RFC 8 rules 38 and 39.
- **A hash is no signature.** It shows a mistake, not an attack: whoever changes a file can calculate it again.
- **Killed, repeated, twice at once:** rules 42 to 49.

## What we did not choose, and why

| Alternative                                    | Why not                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| SQL in the file                                | Two files for two databases, and a fault in our SQL would stay in every finished file                                 |
| One file with the model, beside the migrations | An older migration could not be contracted any more: its model is gone. The price is a copy of the model in each file |
| Ordering by the name of the file               | A branch that lives for a week would come in before what is there already                                             |
| The hash of the model as the release           | A model that goes back to an earlier one has the same hash                                                            |
| A number for each step                         | An update of the framework between two runs could number them differently                                             |
| A lock of the database instead of a lease      | `GET_LOCK` does not work on Galera                                                                                    |
| Never `NOT NULL` on MariaDB                    | No rebuild at all. But then the database would not refuse a ticket without a team (S-027.3)                           |

## How to test it

| Rules    | Test                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 27  | Files in a temporary folder. The example, each line of "What is stored" and one of each refused change. Model A, then B, then A again, then C            |
| 11       | Generated: two models that differ at random. The changes, applied to the first, give the second                                                          |
| 29 to 39 | Each line on both databases, with records. The tables at the end equal those that `tablesOf` gives for the new model, except for what was not contracted |
| 31 to 33 | The old and the new release write in turn after expanding: a removed required field, a unique one, a relation, a removed collection                      |
| 42 to 48 | A run is killed before, in and after each step, in a container. The end equals a run without a stop                                                      |
| 49       | A table `note` made by hand: before the first run, and before a later one                                                                                |
| 50       | A transaction holds `ticket` for the whole test. Other reads wait 3 seconds at most                                                                      |
| 57 to 61 | 2,500 records in two workspaces, with a locked one, and one that a person has open                                                                       |
| 64 to 66 | Three releases against three states of the database. A process that starts while contracting begins                                                      |
| 69 to 76 | Each check alone, and two migrations of which only the older can go                                                                                      |

**Tried so far,** on small tables without load: the steps of rule 35 on MariaDB 11.8 with the method named, except dropping a foreign key; on PostgreSQL 16 or its build for Node.js rules 30, 31 and 48, and foreign keys and checks.
**Not tried:** any step while others write, Galera, and rules 33 and 51.

## Open questions

- **Rule 35, last line.** Letting a required column be empty rebuilds the table on MariaDB, and that has to happen while expanding, because the new release writes empty values from its start. The alternative is to refuse this change
  on MariaDB. Proposal: allow it.
- **Rules 20 and 21** go beyond S-023, which is silent on a new `state` or `number` in a collection that exists. Proposal: as written.
- **Rule 51** differs from S-027.1, where every step gives up after 3 seconds. Proposal: the spec speaks of steps that hold up others.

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
