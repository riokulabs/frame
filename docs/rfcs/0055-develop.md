# RFC 55: An app that follows its files

Status: accepted

Stories: S-090.1 to S-090.5

Decisions used: OPS-01, DAT-05, DEV-01, DEV-03, DEV-04, DEV-05, DEV-06

Decisions added or changed: none

## Summary

`dev` starts the database, brings it to the files of the app, runs the app, and does the last two again after each saved file. Until the new app is ready to take over, the old one answers.

The tables of a developer do not wait for a finished migration. They go straight from the model that they have to the model of the files, also if that is a change that no migration allows. `next.json` is written beside that, so a colleague gets one migration.

Values are lost only after a yes, and only in a database for development.

## Example

Tom begins in the morning, and later adds `channel` to a ticket:

```
$ fw dev
Database: started
Tables: as the files
help-desk 0.3.0, framework 0.1.0, in development
...
help-desk is running at http://localhost:3000, after 2.1 seconds

10:31:07  schema/ticket.json
10:31:07  Tables: added ticket.channel
10:31:08  help-desk is running again, after 0.9 seconds
```

He makes a mistake, and then removes the field that three tickets have:

```
10:33:40  schema/ticket.json
  schema.unknown_type
  "strng" is no type of a field.
  Where: schema/ticket.json: fields[4].type
  Fix: write one of string, text, integer, ...
10:33:40  The app answers as before.

10:34:12  schema/ticket.json
In desk@localhost:5432, 3 records have a value in ticket.channel. Without the field, these values are gone for good,
also if you put it back later. Remove them? [y/N]
```

## Rules

### Beginning

1. The command is `dev [--app] [--target] [--json]`. It takes no other option.
2. It first looks for the mode as `start` does (RFC 54 rule 1). If that is not development, the answer is `cli.production_target`. By then nothing was started, written or asked.
3. Then it makes sure that it runs once for each folder. It opens a socket `.run/dev-<8 random hexadecimal digits>.sock`, and asks every other one with such a name. One that refuses belongs to a process that has ended, and is removed. One that answers says `begins` or `runs`. One that says nothing within a second counts as `runs`. If one runs, or one with a smaller name begins, the answer is `cli.busy`. It reads the folder again until nobody new is there: while it asks, another one can begin.
4. The database is tried with the settings of the target. If it answers, it is used as it is.
5. If nothing listens there, the host is `localhost`, `127.0.0.1` or `::1`, and `compose.yaml` stands beside `app.config.json`, it is started with `compose up --detach` of the first of these that runs: `docker compose`, `podman compose`. This may take as long as it does, because the first time also downloads the image; the window says `starting` and shows what the program prints. If it ends with an error, rule 6 holds at once. After it ended, the database has 60 seconds to answer.
6. Otherwise the answer is `database.unavailable`. It names which of the three things of rule 5 is missing, and the settings that name a database elsewhere.
7. After it started a database, `dev` tries its port at every other address of this computer. If one answers, it stops the database again and ends with `database.open_to_others`.
8. `.run/dev.json` keeps that `dev` started the database, until it has stopped it. So one that was left by a `dev` that was killed is stopped at the end of the next one.
9. An app without a collection has no database. Rules 4 to 8 and 27 to 49 do not hold for it.
10. At the end, the app stops as in RFC 11, and then the database if `dev` started it, with `compose stop`. Its data stays. A second Ctrl+C does not wait for either.

### Which files count

11. These count: `app.config.json`, `.env`, the file of `APP_SETTINGS_FILE`, and below the folder of the app each file that ends in `.json`, `.ts`, `.mts`, `.cts`, `.js`, `.mjs` or `.cjs`. Not counted are names that begin with a dot, the folders `node_modules`, `dist` and `tests`, and links that lead out of the folder.
12. A file has changed if the SHA-256 of its content is another one. What `dev` wrote itself is no change.
13. `dev` looks at all of them every 2 seconds, and at once when `fs.watch` says something. A file whose size and time are the same is not read. `fs.watch` alone is not enough: after a folder was replaced, it says nothing about it any more.
14. A round begins when nothing has changed for 100 milliseconds, and 2 seconds after the first change at the latest. A change during a round ends that round before rule 21, or begins the next one after it.
15. If the same file changes in 5 rounds within 10 seconds, the app may be writing it. A warning names it, `dev.file_slowed`, and a change of this file alone then begins a round only when it was quiet for 2 seconds. No other file waits for it. This ends when it was quiet for a minute. No save is ever lost, because nothing here tells a save of the app from one of a person. An editor that saves while somebody types does the same, so the warning says what to do about both.
16. A change of the variables of the process is not seen. The mode is looked for again in each round. If it is not development any more, or the target is another one, `dev` ends as in rule 2, or begins again at rule 4.

### One round

17. These steps come one after the other. The first problem ends the round, and the window says that the app answers as before, or that none runs:

    | Step | What                                                                                                     |
    | ---- | -------------------------------------------------------------------------------------------------------- |
    | 1    | The lock file (rules 18 to 20)                                                                           |
    | 2    | The model from the schema files. Then the types are written (RFC 46), also if a later step has a problem |
    | 3    | `planMigration` (RFC 18), which writes `next.json` or removes it                                         |
    | 4    | A new process prepares the app (RFC 20), with all its code, and waits                                    |
    | 5    | What the tables would lose (rules 34 to 38)                                                              |
    | 6    | The old app stops                                                                                        |
    | 7    | The tables follow (rules 39 to 47)                                                                       |
    | 8    | The new process opens the database, starts the plugins and answers                                       |

18. The app is locked anew (RFC 15) if there is no lock file, or if each difference comes from `app.config.json`: a plugin that is only on one side, a capability with another provider or another `chosen`.
19. Any other difference, such as another version or manifest of a plugin that is on both sides, gives `app.lock_mismatch` with all differences. The lock file stays, also if `app.config.json` changed too, and no code of a plugin runs.
20. After it was locked, the window names each plugin that came or went. For one that came, it names each right that the app gives it (`mayUse`) and each that it asks for and does not have.
21. Until step 6, a round can end without a trace in the database and in the app that runs. The process of step 4 is then ended.
22. The code of the app is loaded in step 4 while the old app still runs. Neither listens for the other: the new process opens no port and no database before step 8.
23. In step 6, what the old app still answers has 2 seconds, in place of the 30 of RFC 36 rule 37. If step 7 or 8 fails, nobody answers. The window has the report, and the next change begins a new round. A round after a failure also begins if the files are as before the last change.
24. The app that starts takes `next.json` as if it were finished. `checkHistory` gives no `migration.unfinished` for it, and in place of `fits` (RFC 19) it looks whether the tables have its model (rule 28). Only `dev` can ask for that, through the pipe of RFC 54 rule 2.
25. The link and the cookie of RFC 31 rules 13 and 14 are made once for each `dev`, and are handed to each new process. So the browser stays inside after each change. A sign-in stays too, because it stands in the database.
26. The window is that of RFC 54, which shows the start anew by its rule 20. The time counts from the first change of the round.

### What the tables have

27. `dev` keeps in the table `sys_develop` which model the tables have. It has one row. Only `dev` makes this table.
28. `model` is the whole model that the tables have, with the collections of disabled plugins (RFC 18 rule 5), and `hash` its hash. `goes_to` is the model of a change that has begun, and empty otherwise. `steps_done` says how many of its steps are finished. `left_out` lists each stricter rule that the model has and the tables do not have yet (rule 42).
29. A database is **one's own** if the row has the ID that stands in `.run/dev.json`, and `ran_elsewhere` is `false`. `dev` makes both when it finds a database without a table, a view or a routine. In any other database, it makes the row with `ran_elsewhere` as `true`.
30. An app that starts with `start` in production sets `ran_elsewhere` to `true` before it answers, if there is such a table. If it cannot, it does not start.
31. If the database is not one's own, a person has to type the name of the target before anything in it changes: in each run of `dev`, and in a round in which the target became another one. What was typed is compared by RFC 26 rule 29. Without a person, `--target` has to hold the name (RFC 26 rule 30). A yes never makes a database one's own.
32. A database without the table `sys_develop` has the model of the last migration that its journal has as expanded. If that migration is not among the files, the answer is `migration.wrong_start`. If its contracting is not finished, the model of the tables is that of this migration together with everything that it has not removed yet, and without each stricter rule that is not there yet. So what is left of it is a change like any other: rule 35 counts it, rule 36 asks, and nothing is removed before that. As long as there is no `sys_develop`, a process of another release that still uses the database (the first check of RFC 19 rule 43) gives `migration.still_in_use`, before anything has changed.
33. A table that is neither in the model of rule 28 or 32, nor in `goes_to`, nor one of the framework, gives `migration.unknown_table`, which names all of them. Nothing has changed by then, and no name that is typed helps. Tables that belong to an extension of PostgreSQL, such as those of PostGIS, are left alone. So are `sys_try_` tables that a run left (RFC 19 rule 15), which are removed.

### What would be lost

34. The changes from the model of the tables to that of the files are worked out as in RFC 18 rules 10 and 11. Its limits (rules 12, 14 and 21) do not hold here: they were tested in step 3 against the last finished migration.
35. These lose something, and are counted over all workspaces, also in records in the trash:

    | Change                           | Counted                              |
    | -------------------------------- | ------------------------------------ |
    | A collection was removed         | Its records                          |
    | A field was removed              | Records that have a value in it      |
    | A field has another type         | Values that rule 43 cannot take over |
    | An option or a state was removed | Records that have it                 |

    A plugin that is only disabled loses nothing: its tables stay.

36. If nothing is lost, nothing is asked. Otherwise one question names each loss with its number, the target, and that a value does not come back when the change is taken back. In one's own database, `y` or `yes` is enough. In any other, the name of the target is typed each time.
37. While the question stands, the old app answers, and a change of a file takes the question back and begins a new round. After the yes, everything is counted once more. If a number grew, it is asked again.
38. Without a person, the answer is `migration.confirm_loss`, with each loss and its number. No option gives this yes. The yes holds for this change of this database, and is not written into `next.json`.

### The tables follow

39. This takes the lease of RFC 19 rules 16 to 18, with the account of RFC 26 rule 48. If another run has it, the answer is `cli.busy`.
40. The steps are those of RFC 19 rule 2, for each change first "Expand" and then "Contract", without waiting: `sys_process`, the 24 hours and the cost of a step do not count here, and no step names an `ALGORITHM` or a `LOCK`. Their order is fixed by the two models, whatever RFC 19 rule 2 says of a single change: (1) each foreign key goes that the new model does not have, or whose field or collection changes; (2) what is removed; (3) the new names; (4) new collections, without foreign keys; (5) other types and values; (6) new fields; (7) stricter rules; (8) the foreign keys that are missing, by RFC 19 rules 11 to 13. So a name is free before something else takes it, and a table is there before something points to it.
41. These are added:

    | Change                                             | Steps                                                                                            |
    | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
    | A table or column has another name (RFC 17 rule 3) | It is renamed, by way of `sys_tmp_<hash>` if the name is still in use                            |
    | A field has another type                           | A column `sys_tmp_<hash>`, the values by rule 43, the old column goes, the new one gets its name |
    | An option was removed                              | The value goes, and becomes the default if the field has one                                     |
    | A required field without a default loses a value   | Its column first takes empty values. Then rule 42 holds for `required`                           |
    | A state was removed                                | The record gets the `initial` of the field                                                       |

42. A rule that is stricter, such as `required`, `unique` or a smaller `max`, loses no value and is not asked about. It reaches the database only if no record breaks it. Otherwise the step is left out, `left_out` gets the rule, and the column stays as a field without this rule has it. The app runs with the new rule, and the window says for each such rule how many records break it. Each round tries what stands in `left_out` again, also if the models do not differ.
43. A value is taken over by another type in the first of these ways that the type of the new field accepts, without its limits, for which rule 42 holds: as it is; as text, if it is a number, `true` or `false`; as the number, `true` or `false` that a text says. Otherwise it is lost. For a relation, the record has to be there too.
44. A new field gets the fill value that stands for it in `next.json`. Without one, old records stay without a value.
45. `data` changes the records, as in RFC 19 rules 31 to 35: `version` rises, `edit_version` stays, and the history has the cause `migration`. What was removed leaves the history and the trash too (RFC 19 rule 49).
46. `goes_to` is written before the first step. `model` takes its place after the last one, and `goes_to` is empty again. After each step, `steps_done` rises. A `dev` that goes on after a crash skips the finished steps. Only the first of the others can be done already, and it looks whether it is: the order of rule 40 makes that plain also for two fields that swapped their names. A `dev` that finds `goes_to` first goes there without the question of rule 36, because that yes was given. If the database is not one's own, it asks for the name of the target before that (rule 31). Then it begins its round.
47. At the end, the journal has each finished migration of the files as expanded and contracted, if the tables have the changes of all of them, which is always so after rule 46. As long as one of its rules stands in `left_out`, a migration stands there as expanded only, and as contracted once the rule is in the tables. So `start` works on this database as soon as nothing is unfinished.

### The other commands

48. On a database with `sys_develop`, `migrate expand` and `migrate contract` change nothing, and `start` compares `hash` with the last finished migration. If the tables have its model, all three go on or succeed. Otherwise the answer is `migration.follows_files`, which names `dev`. The tables could have a required column that the app does not know. This holds while the mode is development.
    In every other mode, `migrate expand` and `migrate contract` take the database back for the migrations before they do anything else. This needs the tables to have the model of a finished migration of the files, not only of the last one, and `goes_to` to be empty. Under the lease of rule 39, they write the journal up to that migration as rule 47 says, and remove `sys_develop`. Then they do their work as on any other database, with all checks of RFC 19. If the tables have the model of no finished migration, the answer is `migration.follows_files`, nothing has changed, and `fix` says to finish the migration with these changes in the folder where the tables were made. It never names `dev` there, and neither does `start` in production.
49. `database reset` removes `sys_develop` too. The next `dev` finds an empty database, and it is one's own.
50. All other commands work while `dev` runs. What they write into the files is a change like any other.
51. `create` prints these commands in place of those of RFC 26 rule 44: go into the folder, install, `dev`.

### With `--json`

52. The form is that of RFC 54. A person is never there. These events are added, and their names stand in `events.ts`:

    | Event           | When                         | `values`                                                                                       |
    | --------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
    | `dev.files`     | A round begins               | `files`: at most 20 paths from the folder of the app, and `more`                               |
    | `dev.database`  | Rules 4, 5 and 10            | `state`: `used`, `starting`, `started` or `stopped`                                            |
    | `dev.locked`    | Rule 20                      | `added`, `removed`: keys of plugins                                                            |
    | `dev.right`     | Rule 20, for each right      | `right`, `given`                                                                               |
    | `dev.tables`    | Step 7 is done               | `changes`: at most 50, such as `add ticket.channel`, `more`, `milliseconds`                    |
    | `dev.breaks`    | Rule 42, for each rule       | `field`, `rule`: its name in the schema file, such as `required`, `unique` or `max`, `records` |
    | `dev.as_before` | A round ended with a problem | `runs`: whether an app answers                                                                 |

    A problem is `run.problem`, and a warning `run.warning`.

### The first part: a database that runs already

53. The first part starts the app again after each saved file, on a database that runs and with tables that somebody has brought up to date. It has rules 1 to 3, 9, 11 to 16, 21, 23, 25 and 26, of rule 52 what these need, and rules 54 to 58. These take the place of rules 17 and 22 until the tables follow the files. A lock file that does not fit gives the report that `start` gives.
54. **The new app gets ready before the old one stops.** A round prepares the app in a new process, writes its types, opens the database, compares the tables, and starts the plugins. Only then the old app stops. It takes no new connection from the first moment of a stop (RFC 36 rule 37), and as soon as its port is closed, it says so through its pipe and the new one opens it. So the old app still answers what has begun while the new one answers what comes. The new one takes jobs once the old one has ended. Rule 22 forbids this for later, because the tables could change in between. Here they never do, so the two stand side by side as two servers do in production.
55. A request that has begun has the 2 seconds of rule 23. Between closing the port and opening it again, nobody listens for less than half a second, also while such a request still runs or a plugin of the old app takes its time to stop. A request at this moment is refused. `dev` does not hold the port itself: it would have to pass on every request, and then addresses, streams and errors would differ from those in production.
56. If the tables do not have the model of the files, the round ends with `migration.missing`, `migration.unfinished` or `migration.not_applied`, the old app goes on, and the window names the one command that comes next. `migrate expand` changes no file. So as long as the last round ended with `migration.not_applied`, `dev` tries again every 2 seconds. The new process may stay for that and look by itself.
57. If a plugin cannot start beside the old app, the old one stops, and the round goes on once more with the new one alone. Some plugins have a port or a file that only one process can have, and otherwise such an app would never get its new code. If the plugin fails again, nobody answers, as in rule 23. An error that nobody caught while the plugins start is a mistake of the code, and the old app goes on. Only if the system says with it that somebody else has what it wants (`EADDRINUSE`, `EEXIST`, `EBUSY`, `EAGAIN` or `EWOULDBLOCK`, also in a `cause`), the old app stops as well.
58. The link and the cookie of rule 25 go to each new process through its pipe, never as an argument or a variable: other programs can read those.
59. **Nothing of the app stays when `dev` is gone.** If `dev` is stopped in the middle of a round, every process gets its stop at once. If `dev` is killed, each app ends by itself, after 10 seconds at the latest also one whose code hangs and hears of nothing.

## Tables and types

On PostgreSQL. MariaDB has the types of RFC 16 rule 38:

```sql
CREATE TABLE "sys_develop" (
  "id"            smallint    NOT NULL PRIMARY KEY, -- always 1
  "owner"         uuid        NOT NULL,             -- rule 29
  "ran_elsewhere" boolean     NOT NULL,
  "model"         jsonb       NOT NULL,
  "hash"          varchar(71) COLLATE "C" NOT NULL,
  "goes_to"       jsonb,
  "steps_done"    integer     NOT NULL,             -- 0 without goes_to
  "left_out"      jsonb       NOT NULL              -- rule 42
);
```

The account of the app may read it, and change `ran_elsewhere` alone.

```ts
// database
export interface Developed {
  readonly model: Model;
  readonly hidden: readonly Collection[];
  readonly goesTo?: Model;
  readonly stepsDone: number;
  readonly leftOut: readonly LeftOut[];
  readonly isOwn: boolean;
}
export function readDeveloped(options: RunOptions, owner: string): Promise<Outcome<{ readonly developed: Developed }>>; // rules 29, 32 and 33
export function lossesOf(options: RunOptions, from: Developed, to: Model): Promise<readonly Loss[]>; // rule 35
export function follow(options: RunOptions, from: Developed, to: Model): Promise<Outcome<Followed>>; // rules 39 to 47
export interface Loss {
  readonly change: ChangeRef;
  readonly records: number;
}
export interface Followed {
  readonly changes: readonly ChangeRef[];
  readonly breaks: readonly LeftOut[];
}
export interface LeftOut {
  readonly field: ChangeRef;
  /** Its name in the schema file, such as `required` or `max`. */
  readonly rule: string;
  readonly records: number;
}
// RecordWork of RFC 19 gets:
//   convert(task: { workspaceId; collection: Ref; field: Ref; from: Field; ids }): Promise<void>;  // rules 41 and 43

// runtime: a process of step 4, over the pipe of RFC 54
export type ToApp = { readonly go: true } | { readonly stop: true };
```

`RunOptions`, `ChangeRef` and `Outcome` are those of RFC 18 and 19.

```
packages/core/cli/src/dev/           dev.ts  files.ts  once.ts  round.ts  ask.ts  compose.ts
packages/core/database/src/develop/  developed.ts  losses.ts  follow.ts
packages/core/data/src/migrate/      convert.ts
```

No package is added. `cli` starts the program for containers with a list of arguments, never through a shell.

## Errors

| Code                      | When               | What to do                                                                                                     |
| ------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `cli.production_target`   | Rules 2 and 16     | Name a database for development                                                                                |
| `cli.busy`                | Rules 3 and 39     | Use the one that runs, or stop it                                                                              |
| `cli.wrong_target`        | Rules 31 and 36    | Type the name that the question shows                                                                          |
| `cli.missing_value`       | Rule 31            | Give `--target`                                                                                                |
| `database.unavailable`    | Rule 6             | Install a program for containers, or name a database that runs                                                 |
| `database.open_to_others` | Rule 7             | Let `compose.yaml` publish the port at `127.0.0.1` alone                                                       |
| `app.lock_mismatch`       | Rule 19            | Look at the differences, then `resolve`                                                                        |
| `migration.confirm_loss`  | Rule 38            | Answer at a terminal, take the change back, or `database reset`                                                |
| `migration.unknown_table` | Rule 33            | Use another database, or remove the tables                                                                     |
| `migration.wrong_start`   | Rule 32            | Get the files of this database, or `database reset`                                                            |
| `migration.still_in_use`  | Rule 32            | Stop the processes of the release that it names                                                                |
| `migration.follows_files` | Rule 48            | In development, run `dev`. In production, `migrate expand`, or first finish the migration that the tables have |
| `dev.file_slowed`         | Rule 15, a warning | Let the editor save less often, or the app write to a folder that does not count, such as one with a dot       |

## Security and tenancy

- **The database of a real app:** four things stand in front of it. The word `development` has to come from outside of the app together with the target (rule 2). Production marks a database that it used (rule 30). One that is not one's own needs its name each time (rule 31). And a strange table ends everything (rule 33). One that began with `dev` and went live gets its next migration from `migrate expand`, with all checks (rule 48).
- **The app of a stranger:** `dev` runs its code, and each file that is saved runs at once. The help says so.
- **Other computers:** the app answers this computer alone (RFC 31 rule 11), and rule 7 looks at the database.
- **Passwords:** the program for containers reads them from `.env` by itself. They are in no argument and in no event. Texts of files and names are shown as RFC 26 rule 16 says.
- **Workspaces:** losses are counted and values changed for all workspaces of the database, each in its own transactions, as in RFC 19 rule 31.
- **A crash:** before step 6, the old state is whole. During step 7, rule 46 goes on. Two `dev` for one database from two folders: the second one is not its owner, and has to type the name.
- **Text from the values:** no question and no event has a value of a record, only numbers.

## Changes to other RFCs

- **RFC 18:** rule 27, `checkHistory` takes `next.json` for a process of `dev`.
- **RFC 19:** rules 29 and 42, a database with `sys_develop` (rule 48 here). `RecordWork` gets `convert`.
- **RFC 20:** `runApp` can wait between preparing and starting, and looks at `sys_develop` (rules 30 and 48 here).
- **RFC 36:** rule 37, the 2 seconds of rule 23 here.
- **RFC 26:** the command `dev` in rule 1, and what `create` prints in rule 44.
- **RFC 31:** rules 13 and 14, with `dev` the link and the cookie hold until `dev` ends.
- **RFC 54:** rule 2 holds for `dev` too, with one child after the other, and the time of `start.again` counts from the change.

## What we did not choose, and why

| Alternative                                           | Why not                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expanding and contracting `next.json` again and again | No second way to change tables. But it cannot change the type of a field or take an option away, and that is what somebody does fifty times a day |
| An empty database after each change of the schema     | Much simpler. But the records that somebody typed in are gone each time                                                                           |
| Exchanging single modules in the running process      | Faster than a new process. But old timers and caches stay, and looking for such a fault takes longer than all the time that was saved             |
| Stopping the old app first                            | One process at a time, and less memory. But after each mistake nobody answers                                                                     |
| A package that watches files                          | It knows more systems. But looking at all files every 2 seconds finds the same, without a dependency                                              |
| `fs.watch` alone                                      | No looking around. But in a trial it lost a folder that was replaced, as Git does when somebody changes the branch                                |
| A database for each branch                            | Nobody is asked after a change of branch. But it needs the right to make databases, and the records are then in another place                     |
| An option that says yes to each loss                  | Programs would never stop. But then an assistant deletes what a person typed in, and nobody was asked                                             |

## Left out

- Records to begin with (S-094), and changing the page in the browser without loading it again.
- Code of plugins for the interface: there is none yet.
- A number for the speed. It is measured with the first version, with 10 and with 200 collections on both databases, and then stands in S-090.
- A choice of the program for containers, beyond the order of rule 5.

## How to test it

| Story   | Rules               | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-090.1 | 3 to 10             | In a container with a program that stands for `compose`: not running, running, none installed, no answer, killed and begun again. Two at the same moment, 50 times: one goes on. A port that is open to others: stopped again                                                                                                                                                                                                                                                                                                                                                                               |
| S-090.2 | 11 to 16            | A file that is saved, replaced and removed, a folder that is replaced, ten at once, one saved during each step of rule 17. A file that the app writes at each start: one warning, and each round waits for 2 quiet seconds. One that a person saves six times in 10 seconds: the last save is in the app. `node_modules`: nothing                                                                                                                                                                                                                                                                           |
| S-090.1 | 53 to 58            | A saved route answers in its new form. A request of 1.5 seconds that had begun is answered, and meanwhile the port is closed for less than half a second. A plugin that listens at a port of its own: the new code answers. A changed schema: the command, and after `migrate expand` the new app without another save. The browser stays in. Ctrl+C in each step                                                                                                                                                                                                                                           |
| S-090.2 | 17 to 26            | A mistake in the schema, in code, in a role: the old app answers the same as before. One that shows only at the start: nobody answers, and the next save works. The browser stays in. Another version of a plugin, alone and with a change of the configuration: none of its code runs                                                                                                                                                                                                                                                                                                                      |
| S-090.3 | 24, 34, 47          | Ten changes, then `finish`: one migration, and an empty database that is expanded with it has the same tables. A colleague's migrations over one's own: the tables are those of the files                                                                                                                                                                                                                                                                                                                                                                                                                   |
| S-090.4 | 35 to 38, 43, 45    | Each row of rule 35 with 0 and 3 records, one of them in the trash. A smaller `max` with 12 longer texts: no question, all 12 are there. The question taken back by a save, and a number that grows while it stands. Each pair of types, with values that fit and that do not. `--json`: the problem, and all values are there                                                                                                                                                                                                                                                                              |
| S-090.4 | 41, 42, 46          | Two fields that swap their names. A field that is removed while another one gets its name. A relation that becomes a text while its collection is removed, and a text that becomes a relation to a new collection, each in one save and killed after each step. A required field without a default that loses its values. A rule that three records break: `start` works, and after they were filled the next round has the rule in the tables. Killed after each step, on both databases: the next `dev` has the tables of the files, compared as in RFC 19 rule 65, and every value that was not given up |
| S-090.5 | 2, 16, 29 to 33, 48 | **(S)** Each word for the environment, from each place. A database of `migrate expand`, one after `start` in production, one expanded with a migration that removes a field with 200 values, with and without a process of the old release, one with a strange table, one of another folder. "yes" in place of the name. A database that `dev` made goes live and gets a second migration by `migrate expand`. The help of PostGIS stays                                                                                                                                                                    |
| S-090.5 | 36, 52              | **(S)** A line break in the name of a field, and the passwords: in no line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Tried so far** with Node.js 26.15.1 on Linux: `fs.watch` with `recursive` hears a plain save, a file that an editor replaces, a new folder and ten files at once. After a folder was removed and made again, it said nothing about saves in it. Not tried: macOS and Windows, and `compose` of either program.

## Changes

- 2026-12-26, rules 53 to 58: a first part without rules 4 to 8 and 27 to 51. This RFC is older than routes, services and jobs. As long as the tables do not change, the new app can get ready beside the old one, so the port is closed for a moment only.
- 2026-12-26, rules 3, 14, 15, 56 and the new rule 59: as building the first part showed. With 10 seconds, rule 15 slowed whoever has an editor that saves by itself.
- 2026-12-26, rule 57: an error that nobody caught no longer ends the old app, unless the system says that somebody else has what it wants.
