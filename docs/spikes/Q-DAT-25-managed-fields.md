# Spike: managed fields without false conflicts or lost writes

Decision: DAT-46 Result: failed Date: 2026-12-22

One part of the mark is missed, on both databases: an edit that names `version` is refused because of a managed write. Edits that name `edit_version` were never refused for that reason.

## Question and pass mark

> Do managed fields work without false conflicts or lost writes?

> On PostgreSQL 16 and MariaDB 11.8, let 10 clients edit one record while a plugin writes its managed field 1,000 times, half of them while the record is locked. Pass: no managed write is refused by the lock, no edit fails because of a managed write, no value is lost, and no other code can write the field. If it fails, keep the value in the plugin's own collection.

## What was run

- PostgreSQL 16.16 and MariaDB 11.8.10, one server each, in containers on one desktop computer: 4 CPUs and 6 GB for the first runs, 2 CPUs and 4 GB for the last ones, while another database was being loaded. The parts of the mark are counts, not times. Isolation: read committed. Up to 3 repeats after a deadlock.
- A small write path built from the design: lock the record, check owner, lock and version, write, run hooks, save history and event, all in one transaction.
- In every run, 10 clients read the ticket, wait up to 12 ms, and save an edit (80%) or add to a counter (20%). A plugin writes `csat_score` 1,000 times. The ticket is closed and reopened after every 20 of them. One more client keeps trying to write the field without being its owner.
- A separate check reads the stored rows, the history and what each caller was told. It rebuilds the record from its history, version by version.

| Way of writing | What the plugin does                                                      | What an edit names            |
| -------------- | ------------------------------------------------------------------------- | ----------------------------- |
| Plain          | Writes the field; one writer                                              | `edit_version`                |
| Survey         | Updates its own survey row first, then the field; 4 writers               | `edit_version`                |
| Child first    | Inserts a row that points to the ticket, then writes the field; 4 writers | `edit_version`                |
| Ticket first   | Locks the ticket, then as "child first"; 4 writers                        | `edit_version`                |
| Full version   | As plain                                                                  | `version`, as `If-Match` does |

## Results

| Part of the mark                                                                | PostgreSQL 16       | MariaDB 11.8      | Met    |
| ------------------------------------------------------------------------------- | ------------------- | ----------------- | ------ |
| Managed writes on a closed ticket, refused because it is closed                 | 0 of 9,000          | 0 of 12,000       | yes    |
| Edits refused because of a managed write, edit names `edit_version`             | 0 (15 runs)         | 0 (20 runs)       | yes    |
| Edits refused because of a managed write and nothing else, edit names `version` | **1,580** in 3 runs | **987** in 3 runs | **no** |
| Values lost: managed, edited or counted                                         | 0                   | 0                 | yes    |
| Writes of the field by other code, through the write path                       | 0 of 18,426 tries   | 0 of 61,498 tries | yes    |

The runs with child first on PostgreSQL are not in this table, because they did not reach 1,000 writes. See finding 2.

Also counted: 5,195 edits on PostgreSQL and 5,109 on MariaDB were saved although a managed write had come between reading and saving. That is the case the mark asks about, so the zeros are not empty.

On MariaDB, 3 more managed writes on a closed ticket were not made, because of a deadlock and not because the ticket was closed (finding 2). So not all 12,000 were written.

**All runs, also those that the table does not show:**

- MariaDB with `version` has 4 runs. The fourth had 3,499 conflicts without a real edit, among 3,499 to 3,904 in all four, but it did not tell managed writes from counters. It counts in the first and the last row of the table, and not in the third.
- Five earlier runs with `version` on PostgreSQL were replaced for the same reason, and their results were not kept.
- Six PostgreSQL runs with child first were stopped by their time limit and gave no result, so it is not known how many of their writes were made.
- The causes were added to the scripts between the runs. The runs with `edit_version` are from the version before. In the write path, the kind of row lock became a setting at the same time, with the same lock as before unless a run names another. The older version of the scripts was not kept.

### Findings

1. **`version` gives false conflicts.** The causes of all conflicts in the 3 runs on each database:

   | Between reading and saving came    | PostgreSQL 16 | MariaDB 11.8 |
   | ---------------------------------- | ------------- | ------------ |
   | A real edit or transition          | 1,215         | 7,996        |
   | Only managed writes                | 1,580         | 987          |
   | Only counter changes               | 1,534         | 5,461        |
   | Managed writes and counter changes | 6,065         | 4,997        |

   The write path does what the design says: a managed write raises `version`, and `If-Match` compares `version` exactly. So a REST client that uses `If-Match` is disturbed by a managed field, as it is by a counter, and one that sends `edit_version` is not.
2. **Child first is refused with deadlocks, on PostgreSQL most of the time.** Inserting a row that points to the ticket takes a shared lock on it. The later write needs the full lock, and two such writers wait for each other.

   | 4 writers                                                     | PostgreSQL 16                                              | MariaDB 11.8                       |
   | ------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------- |
   | Child first                                                   | 23 of 40 refused after 3 repeats, up to 21 s for one write | 16 of 5,000 refused, 2,095 repeats |
   | Ticket locked first                                           | 0 of 5,000, no repeats                                     | 0 of 5,000, no repeats             |
   | Child first, with `FOR NO KEY UPDATE` instead of `FOR UPDATE` | 0 of 1,000, no repeats                                     | does not exist there               |

   PostgreSQL looks for a deadlock only after one second, so nearly everything waits. Only one run, of 40 writes, came to its end; six others were stopped by their time limit without a result: two runs of 40 writes after 100 s, three runs of 200 writes after 170 s, one run of 1,000 writes after 300 s. Nothing was lost in the runs that ended: the caller was told, and the whole action was undone. These writes were not refused because the ticket was closed, so this does not count as a miss of the first part of the mark. It would block a plugin all the same.
3. **Direct SQL writes the field.** The owner rule lives in the write path. An `UPDATE` that goes around it changed the field on both databases, without a new version or history. "No other code" is true only while plugins cannot send their own SQL to another owner's table.
4. **The owner must be known for each piece of code, not for each action.** On purpose, a hook and a nested action were given the owner of the action that called them. Both then wrote the field, on both databases, and the check noticed it.
5. **A mixed edit follows the stricter rule.** When the owner writes its managed field and a normal field in one edit on a closed ticket, the whole edit is refused.

### Does the experiment notice a mistake?

One rule was broken on purpose at a time, with 200 managed writes, on both databases:

| Broken rule                                            | Noticed as                         | PostgreSQL 16 | MariaDB 11.8 |
| ------------------------------------------------------ | ---------------------------------- | ------------- | ------------ |
| A managed write raises `edit_version`                  | False conflicts                    | yes           | yes          |
| A closed ticket refuses managed fields too             | Refused managed writes, 100 of 200 | yes           | yes          |
| The owner is not checked                               | Writes by other code               | yes           | yes          |
| The owner is taken from the calling action             | Writes by other code               | yes           | yes          |
| An edit writes the whole old record back               | Lost values                        | yes           | yes          |
| `version` is set before `edit_version` in the `UPDATE` | Wrong `edit_version`               | no difference | yes          |

The last one is as expected: PostgreSQL uses the old values in the whole statement, MariaDB the new ones. It confirms the rule to set `edit_version` first.

## What was not tested, and why

- 1,000 managed writes with child first on PostgreSQL: far too slow, see finding 2.
- More than one plugin with a managed field on the same record, more than one server, Galera, and a crash in the middle of a write. The mark does not ask for them.
- Speed. The databases shared the computer, and the mark has no limit for it.

## What this means

No decision here. The options:

- **Fallback of the mark:** the value stays in the plugin's own collection. No false conflicts, but lists cannot filter or sort by it without a join.
- **Keep managed fields and accept the conflict for `version`.** Then the promise is smaller: only edits that name `edit_version` are undisturbed. The forms of the admin interface do that; a REST client with `If-Match` must read again and repeat.
- **Keep them, and let a managed write leave `version` alone.** Then `ETag` no longer changes when the shown record does. This was not tested.

If managed fields stay, two rules follow from the findings: lock the target record before inserting rows that point to it (on PostgreSQL, `FOR NO KEY UPDATE` also helps), and give each hook and nested action its own owner.

## How to repeat it

1. One table `ticket` with `version`, `edit_version`, four normal fields, a counter and the managed field; tables for history and events; one plugin table with a unique row for each ticket, and one with many. Both plugin tables have a foreign key to `ticket`.
2. The write path: `SELECT ... FOR UPDATE`; refuse a managed field from another owner; refuse normal fields on a closed ticket; compare the version that the edit names, unless it only adds; `UPDATE` with `edit_version = version + 1` before `version = version + 1`, and leave out `edit_version` for managed and added values; then hooks, history and event; commit. Repeat after a deadlock, 3 times at most.
3. Run the clients, the plugin and the intruder at the same time, as under "What was run". The intruder tries ten ways: another action, another plugin, an edit form, adding, emptying, creating, a transition, a before hook, a nested action and a hook of another plugin.
4. Check from the stored history alone: no gap in the versions, each old value equals the last new one, each reported write is there once, and each conflict has a real edit between reading and saving. A conflict without one is a false conflict.
5. Break one rule at a time and see the check notice it: a managed write raises `edit_version`; the lock stops managed fields too; the owner is not checked; the owner is inherited; an edit writes the whole old record back.
