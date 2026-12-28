# RFC 75: When our own tables change

Status: accepted

Stories: S-076.1, S-076.2, S-076.3, S-076.4

Decisions used: OPS-01 (Agreed), FND-14, EVO-04 (Recommended)

Decisions added or changed: None

## Summary

A new version of the framework can need other tables of its own, such as a new column for jobs. They change with the same three commands as those of the app, while the old and the new version run side by side. [RFC 42](./0042-for-which-version-a-database-is.md) says for which version a database is. This page says how it gets from one to the next.

## Example

```text
$ npm update @riokulabs/frame
$ npx fw-dev migrate expand
framework, form 2: sys_job gets "reason"      instant
app:               nothing to do
$ npx fw-dev start            # one server after the other
$ npx fw-dev migrate contract # when no old one runs any more
```

The app developer writes nothing. In NestJS, each package with tables of its own, such as a queue or one for sign-ins, brings its own script or none, and its release notes say when to run it.

## Rules

### The steps of a form

1. For each form from 2 on, `database` has a list of steps for expanding and one for contracting. They are plain data, of the kinds that a run knows for the tables of an app ([RFC 19](./0019-running-a-migration.md)): a table, a column, an index, filling, making binding, removing. A step holds all that it needs, such as the type and the default of a column for each engine, and takes nothing from the tables of today. A form also names the version that brought it.
2. The steps of a form that was released never change. A mistake in them is repaired by the next form.
3. A database that went through all forms has the same tables as a new one.
4. Expanding only adds. A new column may be empty or has a fixed default, so an older version can go on writing rows without it.
5. A step on a table that can grow costs `nothing` or is `instant` (RFC 18 rule 13), so it is never an index. These are all tables that get rows with the records, requests and jobs of an app: those that are split by month, `sys_record`, `sys_taken`, `sys_made`, `sys_job`, `sys_request_key`, `sys_trash` and `sys_trash_link`. A new table of this kind joins the list. Whatever needs more is written in a new form into new rows, and every version reads both. And no form takes a field away from a member yet, because the history and the trash still have its values: that needs what removes values there for a migration of the app.
6. A column in one of the other tables is filled in groups of 1,000 rows, and only where it is still empty. **A value that can change is filled while contracting only.** Until then every version writes and reads the old column, and the new one stays empty. Otherwise a member whom an older version suspends after expanding would be active again after contracting. While expanding, a form may fill only what never changes once the row is made, and says so (`neverChanges`). It is filled once more while contracting, for the rows that an older version has added since.

### What a person sees before

7. `migrate plan` shows the steps of each form from 2 on beside the changes of the app, with the owner `core`, under the version that brought them, their cost, and which of them cannot be taken back after contracting. It writes nothing about them into a file. It asks no database (RFC 26 rule 49), so it shows them all, also those that a database has already.
8. If the app did not change, there is no migration to finish or to review.

### Expanding

9. `expand` brings a database through each form that is missing, one after the other and each to its end, before the migrations of the app.
10. `begun` becomes the number of a form before its first step, and `expanded` after its last one. If the first run of an older version was cut off, the newer one makes the tables that are missing, and then brings all of them along from the form with which that run began. A step whose column, index or table is there already does nothing.
11. The journal, the lease, waiting for a table and going on after a stop are those of RFC 19 rules 15 to 25. In the journal, a form stands as `form 2` where a migration of the app has its hash, and its last line has the time at which expanding ended. The database with the list of companies has no journal, so there each step looks whether it is done.
12. With several companies, the list of them comes first, then the shared database, then each isolated one. If one fails, the others go on, and only its company is unavailable (RFC 35 rule 27). If it is the list, no server of the new version answers anybody.

### Two versions side by side

13. Each database has its own `oldest` and `filled`, and a server goes by both in each (RFC 42 rule 14). It reads them in the first transaction that needs them, and again in the first one after each look at its open transactions (rule 16). For a column that takes the place of another one:

    | From when                      | It writes                                   | It reads                                     |
    | ------------------------------ | ------------------------------------------- | -------------------------------------------- |
    | Its own form is above `oldest` | The old column, and **empties the new one** | The old one                                  |
    | `oldest` is its form           | **Both**                                    | The new one, or the old one if that is empty |
    | `filled` is its form           | The new one alone                           | The new one                                  |
    - **Why three steps:** while `oldest` rises, some servers still count with the old number. If one of them wrote only the old column behind one that wrote only the new one, filling would skip the row, and the later change would be lost. And whoever still reads the old column would see a member as active who was just suspended.
    - **The new column is never empty** once it is filled, so it is `required` in the same form. A value such as "nothing" is written as a value.
    - **A form that only adds a column** needs none of this.
    - So one server can write form 2 into the shared database and form 1 into an isolated one that was not contracted. After 60 seconds without a sign of life, it saves nothing any more until the next sign: a transaction that is still open is given up.
14. Until contracting, the older version can be started again. It finds everything that was saved meanwhile, and leaves alone what it does not know.

### Contracting

15. If the own form of this version was not expanded yet, `contract` says `migration.not_applied` and does nothing. It begins with a form under the conditions that hold for a migration of the app: no process that knows only an older form, and 24 hours since it was expanded (RFC 19 rule 43). Each database is looked at by itself.
16. In this order: it raises `oldest` and waits, fills, makes the new columns binding, lets the old ones be empty, raises `filled` and waits once more, and only then removes. Without the second wait, it would remove a column that somebody still writes. A form that removes nothing needs only the first one.
    - **To wait** means: after the number is saved, it asks for the time, and goes on when `settled_at` is later than that, and not equal, in the row of each process in `sys_process`.
    - **`oldest` rises in one transaction** that closes `sys_process` and looks for older versions a last time. A process writes its row first and reads the number after that, so one that starts behind it is refused. If `oldest` stands in another database, it rises and is saved there before that transaction ends. Otherwise an older version could come in between, and write the old column alone.
    - **Before `filled` rises, the old column may be empty or gets a fixed value** that nobody reads. A version that no longer writes it could not add a row otherwise. On a table that can grow it is the fixed value, because MariaDB would write the whole table anew for the other one.
    - **`settled_at`** is a time up to which every transaction of the process has ended, in every database. With each sign of life, the process asks for the time, and only then looks which transactions are open. One counts as open from before it reads `oldest`, and after the look each new one reads it anew. `settled_at` is the newest such time whose transactions have all ended, so a server that is never without one gets on too.
    - **The order matters.** If the time were asked for after the look, a transaction could begin in between and read the old number. `contract` would then remove the old column, and that transaction would save into it.
    - **One clock:** both times come from the database with `sys_process`, also when `oldest` was raised in another one.
    - **A process without a sign of life** is left out after `contract` has watched it for 60 seconds. One that stops takes its row away only if none of its transactions is open.
    - **A command that writes,** such as `member add` or `key new`, has a row there too while it runs, and never a `settled_at`: it can open several connections. So `contract` waits until it has ended.
    - **After 4 minutes** `contract` stops with `migration.blocked` and names the process. The next run goes on there.
17. The forms come before the migrations of the app, the oldest first. If one cannot be contracted yet, `contract` says why, leaves out the later forms, and goes on with the migrations of the app. Neither waits for the other.
18. Before it asks for the name of the database, it says that no older version can be started afterwards. Each step that removes something says what of the app or its people goes with it, or that nothing does. If something goes, `contract` names it and asks for a yes. Where nobody sits at a terminal, `--target` is this yes, as for the name of the database, and `--try` names the loss before.
19. The journal has both versions, what was removed and when, and whether the yes to a loss came from a terminal or from `--target`. Right before each removal, the run asks whether it still holds the lease.

### From which version

20. A version brings every form up to date that a version with the same first number has made, and the last one of the first number before it.
21. If the form is older than that, `expand` gives `migration.version_skipped` and changes nothing. The message names the version to install first: the last one of the first number before, which stands beside the forms.

### How we know that it works

22. Until the first release, no form but 1 exists. The tests have two of their own that no package brings. Form 2 has a column for jobs, a filled column for members, a new form of an entry in the history, and a column that goes. Form 3 takes away the column for jobs again, so a database that goes from 1 to 3 in one run needs a step for something that no table of today has.
23. From the first release on, one database of each released version is kept for each engine, made by that version itself, together with the files of its app and what that app said of it (`node tests/old-databases/run.ts keep --version=1.0.0`). It has accounts, tokens, a history, a trash, waiting jobs and things given out. All of it is invented, also its keys, and used nowhere else.
24. Each night and before each release, every kept database is upgraded, and one that was made just then, and an app finds all of it again: its records, history and trash, a job that waited, what is given out, the account with its password, a token, and the first answer to a request that comes again. All times in it are moved first, as if it had been made two hours before. Otherwise a token, the key of a request and the trash would have run out in an older one.

## Tables and types

`sys_process` gets `settled_at`, a time by the clock of the shared database, and `sys_form` gets `filled`, both before the first release. No other table changes but by the forms to come.

```ts
type ForEach = { readonly postgres: string; readonly mariadb: string }; // SQL that we wrote
export interface Form {
  readonly form: number;
  readonly version: string; // the first one that has it, such as "2.0.0"
  readonly expand: readonly FormStep[];
  readonly contract: readonly FormStep[];
}
export type FormStep =
  | { readonly kind: "table"; readonly table: string; readonly as: ForEach }
  | {
      readonly kind: "column";
      readonly table: string;
      readonly name: string;
      readonly type: ForEach;
      readonly standard?: ForEach;
    }
  | {
      readonly kind: "index";
      readonly table: string;
      readonly name: string;
      readonly on: readonly string[];
      readonly unique?: true;
    }
  | {
      readonly kind: "fill";
      readonly table: string;
      readonly column: string;
      readonly value: ForEach; // from the same row
      readonly by: readonly string[]; // the primary key
      readonly neverChanges?: true; // rule 6
    }
  // MariaDB takes the whole column anew, so it needs the type.
  | { readonly kind: "required"; readonly table: string; readonly column: string; readonly type: ForEach }
  | {
      readonly kind: "remove";
      readonly table: string;
      // `type` is without NOT NULL. One of both, if the column is required (rule 16).
      readonly column?: { readonly name: string; readonly type?: ForEach; readonly standard?: ForEach };
      readonly index?: string;
      readonly loses: "nothing" | { readonly what: string }; // of the app or its people, in words (rule 18)
    };
```

```text
packages/core/database/src/run/         forms.ts  run-forms.ts  contract-forms.ts
tests/old-databases/kept/               <version>-<engine>.sql.gz  <version>-<engine>.json
```

## Errors

| Code                        | When                             | What to do                                             |
| --------------------------- | -------------------------------- | ------------------------------------------------------ |
| `migration.not_applied`     | A new version, not expanded yet  | Run `migrate expand`                                   |
| `migration.release_too_old` | An old version after contracting | Start a newer one. Only a backup leads back            |
| `migration.version_skipped` | Rule 21                          | Install the version that it names, expand and contract |
| `migration.still_in_use`    | Rule 15                          | Stop the server that it names                          |
| `migration.confirm_loss`    | Rule 18, without a yes           | Run it in a terminal, or name the database             |
| `migration.blocked`         | Rule 16, after 4 minutes         | End the long transaction, or stop that server          |

## Security and tenancy

- **Only the account for migrations** changes these tables, as today.
- **A new table or column gives the app no new right by itself.** The run gives the account of the app what RFC 19 rule 52 says.
- **A form can change what a right means.** RFC 42 rule 17 holds: a word that a version does not know gives nothing.
- **Killed at any point,** the next run goes on. `begun` and `expanded` say where it stood.

## What we did not choose, and why

| Alternative                                               | Why not                                                                                                                                                              |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Changing our tables when a server starts                  | The account of the app would need the right to change tables, and ten servers would begin at once                                                                    |
| Putting our changes into the migrations of the app        | Each app would have a file about tables that its developer never sees, and it would be another one for each version from which they come                             |
| SQL written by hand for each step                         | Free, but a run that was stopped could not see what is done already. With the kinds of rule 1 it can, and SQL stands only for a type, a default, a table and a value |
| Rewriting old rows of the history                         | Hours for a large app. With `form` in each row, an upgrade takes seconds                                                                                             |
| Waiting with all of this until the first change is needed | Then the first upgrade ever would happen at a customer                                                                                                               |

## Left out

- Parts of the framework with different versions beside each other (`app.mixed_versions`, S-076.3).
- What a plugin changes in its own tables: those are migrations of the app.

## Order of building

| Slice | What                                                                          | After |
| ----- | ----------------------------------------------------------------------------- | ----- |
| 1     | `contract` for the app: binding, then removing, then several at once (RFC 19) |       |
| 2     | `sys_form`: RFC 42 rules 1 to 13                                              |       |
| 3     | Rules 1 to 12 and 20 to 22: steps, planning and expanding                     | 2     |
| 4     | Rules 13 to 19: side by side, and contracting                                 | 1, 3  |
| 5     | Rules 23 and 24: the kept databases                                           | 3     |

## How to test it

With the form 2 of the tests, on both databases:

1. `expand` is killed before, in and after each step, and goes on. Every row is still there, and the tables are those of a new database.
2. An old and a new version write at the same time: jobs, members and changes. Each reads what the other wrote, and no job runs twice or is lost. After contracting, the same once more with the new one alone.
3. A server of the old version runs: `contract` changes nothing. One that was killed does not hold it up. And with the new version alone, an action that began before `contract` suspends a member and is saved during it: the member stays suspended. The same at a company with a database of its own, which is contracted after the shared one.
4. An old version after contracting: it does not start, and has written nothing.
