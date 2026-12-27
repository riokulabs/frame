# RFC 42: For which version a database is

Status: accepted

Stories: S-076.3 (1 to 4), and what S-076.4 needs from the first version on

Decisions used: OPS-01 (Agreed); EVO-04, EVO-12 (Recommended)

## Summary

Each database says in one row which form the framework's own tables have, and which older versions may still use it. Each process says which form it knows. The first released version writes both and refuses what is newer than itself. That cannot be added later, because then the first version would not look.

How a later version changes these tables stands in [RFC 75](./0075-when-our-own-tables-change.md).

## Example

Ana tries version 2 in production, expands and contracts, and then starts a server with the old image by mistake:

```
migration.release_too_old
This database needs form 2 or newer of the framework. This server knows form 1.
Fix: start version 2.0.0 or newer. Only a backup leads back.
```

The server ends, and has written nothing.

## Rules

### The number

1. The **form** of a version is a whole number, `ownForm`, and is 1 in the first release. It rises with each version that changes a table of the framework, or how something is written into one. Two versions that differ only by repairs have the same.
2. Before the first release it stays 1, whatever changes. A database from that time is made anew with `database reset`.
3. A test keeps, for each form and each engine, the hash of the statements that make the framework's tables. If the tables change and the number does not, it fails. From the first release on, a line of this list is never changed.

### The row

4. Each database has the table `sys_form` with one row: the control database, the shared one and each isolated one. The table never changes, in no version.
5. `begun` is the highest form for which expanding began, `expanded` the highest for which it ended, `oldest` the lowest that may still use this database, and `filled` the highest whose new columns all have their values (RFC 75 rule 13).
6. A run that finds no table of the framework makes `sys_form` first, before the tables of the journal and before `sys_directory` and `sys_workspace`, with `begun`, `oldest` and `filled` as its own form and `expanded` 0: a new database never had what an older version looks for. At the end of the first `expand`, `expanded` becomes 1.
7. A table of the framework is one whose name begins with `sys_`, but not with `sys_try_` (RFC 19 rule 15). `sys_test`, the mark of a database for tests, does not count either.
8. The account of the app may only read `sys_form`.

### What is refused

9. Whoever opens a database to serve or to change it first asks which tables of the framework there are, then reads `sys_form`, and only then every other table. In this order, a first run beside it never looks like half a restore. The first line that fits is the answer:

   | What is there                                                          | `fits`                      | `expand` and `contract`     |
   | ---------------------------------------------------------------------- | --------------------------- | --------------------------- |
   | No table of the framework                                              | `migration.not_applied`     | Go on, by rule 6            |
   | `sys_form` without a row, and no other table of the framework          | `migration.not_applied`     | Write the row, and go on    |
   | Other tables of the framework, but no `sys_form`, or one without a row | `migration.unknown_version` | `migration.unknown_version` |
   | `oldest` is higher than `ownForm`                                      | `migration.release_too_old` | `migration.release_too_old` |
   | `begun` is higher than `ownForm`                                       | Go on                       | `migration.release_too_old` |
   | `expanded` is lower than `ownForm`                                     | `migration.not_applied`     | Go on                       |
   | Anything else                                                          | Go on                       | Go on                       |

   "Go on" means that the rules of RFC 19 follow.

10. A server reads `sys_form` before `announce` writes the row of its process. So one that is refused has written nothing. The whole `fits` comes after `announce`, as RFC 19 rule 39 says, and reads `sys_form` once more. For the database with the list of companies, it is asked first whether that is the right one, and only then whether a run has ended there: at a wrong one, waiting would never help. Every command that writes asks all of this too, such as the one for a new key.
11. `migration.unknown_version` ends a server, as `migration.release_too_old` does (RFC 20 rule 38). For an isolated database, both make only its workspace unavailable (RFC 35 rule 27).
12. `database reset` does not look at the form. It removes `sys_form` last. If it is stopped before that, the next `expand` finds no journal and makes all tables. It removes only what the journal names, as RFC 26 says. So it does not help after half a restore, where the journal is missing: then the database is made anew.

### For the versions after it

13. The row of a process (RFC 19 rule 37) also has its `form`. So a later version can see whether one with an older form still runs, although both have the same migrations of the app.
14. A version writes something in a new form only when `oldest` is that form or higher. Until then it writes the older one. So two versions beside each other always read what the other wrote. RFC 24 rule 60 stays for the case that somebody breaks this.
15. A version reads every form from the first one with the same first number on (EVO-04).
16. The number of the database holds for every table of the framework that has no `form` in its rows, such as `sys_member`, `sys_record`, the journal and the directory. A new table needs one only if old and new rows can stand beside each other for ever, as in the history.
17. If a role, a restriction or a token has a word that this version does not know, it refuses: a token with an unknown `scope` gives `auth.missing_scope` for everything, and an unknown part of a grant makes the whole grant worth nothing. An unknown part of a restriction lets nobody pass.

## Tables and types

On both databases:

```sql
CREATE TABLE "sys_form" (
  "one"      smallint NOT NULL PRIMARY KEY, -- always 1
  "begun"    integer  NOT NULL,
  "expanded" integer  NOT NULL,
  "oldest"   integer  NOT NULL,
  "filled"   integer  NOT NULL
);
-- "sys_process" gets
  "form"     bigint -- empty from a release that does not know this column
```

```ts
// database
export const ownForm = 1;
```

```
packages/core/database/src/run/        form.ts
packages/core/database/test/run/       form.test.ts
packages/core/database/test/fixtures/  forms.json
```

## Errors

| Code                        | When   | What to do                                                                                                                                                                      |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migration.not_applied`     | Rule 9 | Run `migrate expand` with this version                                                                                                                                          |
| `migration.release_too_old` | Rule 9 | Start a newer version of the framework. The message has both numbers                                                                                                            |
| `migration.unknown_version` | Rule 9 | Bring back the whole backup, not a part of it. In development: remove the database and make an empty one, because `database reset` needs the journal. It names the tables found |

These three come in the order of S-076: `migration.unknown_version` before `migration.release_too_old`, and both before every other `migration.` code.

## Security and tenancy

- The row has three numbers, and nothing about a workspace or a person.
- Only the account that may change tables writes it. So a fault in the app cannot open the database to an older version.
- **Two first runs at once:** the primary key lets one row in. The other run finds it and goes on to the lease (RFC 19 rule 15).
- **Killed between table and row:** the second line of the table in rule 9.

## What we did not choose, and why

| Way                                               | Cost                                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The version of the framework in place of a number | An old version would have to know which later ones are only repairs                                                                        |
| A line in the journal                             | `fits` compares the migrations of the app there. And the journal is itself a table that may change                                         |
| A number in each row of each table                | It says which rows are old. But members, roles and tokens are changed in place, so one number for all is right and costs nothing           |
| Waiting until the first change                    | Nothing to build now. But then the first version would work with a newer database as if it were its own, and S-076.3 asks that it does not |

## How to test it

| Rules    | Cases                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 3   | A column more in `sys_member` without a new number fails                                                                                                                                                                                                                                                                                                                     |
| 4 to 8   | A first run that is killed after each statement, and goes on, on both databases. Two first runs at once. With `many`: all three kinds of database have the row                                                                                                                                                                                                               |
| 9 to 12  | Each line of the table, by changing the numbers by hand. A refused server leaves no row in `sys_process`. One table alone, as after half a restore: `database reset` changes nothing, and `expand` works on an empty database. Two first runs, one held between its two questions. An isolated database with `oldest` 2: only its workspace is away. A reset that is stopped |
| 13 to 17 | The row of a process has 1. A token with an unknown scope can neither read nor write                                                                                                                                                                                                                                                                                         |

**Not tried yet:** two versions beside each other. [RFC 75](./0075-when-our-own-tables-change.md) has the test for it.

## Changes to other RFCs

- **RFC 19:** `sys_form` before rule 15, rule 9 before rules 27 and 38, `form` in `sys_process`, and `sys_form` among the tables of its rule 53, which the account of the app may read. **RFC 20:** rule 10 before its rule 36, and `migration.unknown_version` in its rule 38.
- **RFC 35:** `sys_form` as the first table in its rule 18, step 2. **RFC 26:** rule 12 beside its rules 33 to 35.
- **RFC 39:** an unknown `scope`, in its rule 6.
