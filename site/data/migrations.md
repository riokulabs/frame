# Migrations

A migration is a file that says how your tables change. A command writes it from the difference between `schema/` and the migration before. You read it, commit it, and run it.

```sh
npx fw-dev migrate plan
npx fw-dev migrate finish --name=add-notes
npx fw-dev migrate expand
```

| Command            | Does                                                                        | Touches the database |
| ------------------ | --------------------------------------------------------------------------- | -------------------- |
| `migrate plan`     | Says what changes and what it costs, and writes `migrations/next.json`      | no                   |
| `migrate finish`   | Gives the plan a name and a date. From now on nobody changes this file      | no                   |
| `migrate expand`   | Runs what is new, on each database that has not had it                      | yes                  |
| `migrate contract` | Finishes it, once no older version of the app runs. See [below](#finish-it) | yes                  |

`plan` says what each change costs:

```text
Planned in migrations/next.json:
  add invoice.note (app): instant
```

| It says                      | Means                                                     |
| ---------------------------- | --------------------------------------------------------- |
| `nothing stored changes`     | Only the app knows it                                     |
| `instant`                    | Quick, however many records there are                     |
| `works through every record` | Takes longer with many records. The app goes on meanwhile |
| `removes data`               | You have to say yes to it                                 |

While you develop, `dev` waits until you have run `expand`, and goes on by itself.

## What is possible

| You change                                                 | Today                                                                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A new collection                                           | Yes, with everything in it                                                                                             |
| A new name for a field or a collection, with the same `id` | Yes, and nothing stored changes. Your routes, roles and callers need the new name                                      |
| A new field                                                | Yes. Records from before have it empty, also if it has a `default`                                                     |
| A new field that is `required`                             | Yes, see [below](#a-new-required-field)                                                                                |
| Another option in an `enum`, a new `default`               | Yes                                                                                                                    |
| Another `max`                                              | Yes, at once. With a smaller one, longer texts stay until somebody changes them, and the column stays as wide as it is |
| An index                                                   | Yes                                                                                                                    |
| `required` taken out                                       | Yes                                                                                                                    |
| A field that becomes `unique`, or a new one that is        | **No.** Only in a new collection                                                                                       |
| Another `type`, or an `enum` option taken out              | **No.** Add a new field, copy the values with a [job](../core/jobs.md), then use the new one                           |
| A field or a collection taken out                          | Planned and expanded, but its data stays in the database. See [below](#finish-it)                                      |

What is not possible ends with `migration.unsupported_change`, before anything has changed.

## A new required field

Records from before have no value for it. Give them one, in a file:

```json title="answers.json"
{
  "fill": [
    {
      "collection": { "owner": "app", "id": "col_invoice" },
      "field": { "owner": "app", "id": "fld_invoice_language" },
      "value": "en"
    }
  ]
}
```

```sh
npx fw-dev migrate plan --answers=answers.json
```

Without a value, they keep the field empty, although it is `required`: your code can meet a `null` there, and types do not say so. New records always need one.

## Say yes to a loss

If you take out a field, the plan stops with `migration.confirm_loss`, and prints the answer that it needs:

```text
To say yes to all of it, the file for --answers holds: {"confirm":[{"change":"remove","collection":{"id":"col_invoice","owner":"app"},"field":{"id":"fld_invoice_email","owner":"app"}}],"adopt":[]}
```

Write that into a file, and plan again with `--answers`. In a terminal, `plan` asks you in place of that.

**Did you only rename it?** Then the `id` has changed by mistake. Put the old one back, and the plan says `rename`.

## Without a stop

A new version of your app starts while the old one still answers. So every migration has two parts:

1. **`migrate expand`** adds what is new. The old and the new version both work with the database. Then start the new version, and stop the old one.
2. **`migrate contract`** finishes it: new rules hold for everybody, and what was taken out goes.

So run `expand` before you start the new version. The app does not start with a database that is behind: `migration.not_applied`.

### Finish it

```sh
npx fw-dev migrate contract --try
npx fw-dev migrate contract
```

`--try` only shows what would happen and what stands in the way. The command itself asks for the name of the database, so that nobody finishes the wrong one. In a script, give it with `--target=desk@db.example.com:5432`.

**Afterwards, no older version can use this database.** Wait with it as long as you may want to go back.

New rules become binding: a field that has to be filled, a value that is there only once, a link that has to point to a record. Your app goes on saving meanwhile, also while the database looks at a large table. If somebody saves a record that breaks a rule just then, `contract` names it and stops. Correct it, and start again: it goes on where it was.

> **Today, `contract` cannot remove anything.** A migration that removes something stays open as a whole, also with its new rules, and those behind it wait too. That does no harm: your app works, `expand` goes on running new ones, and the old data just stays there. So put a new rule and a removal in two migrations, the rule first. `--try` announces such a removal all the same.

| `code`                         | When                                     | What to do                                       |
| ------------------------------ | ---------------------------------------- | ------------------------------------------------ |
| `migration.still_in_use`       | A server of an older version runs        | Stop it. One that was killed counts for a minute |
| `migration.too_early`          | `expand` was less than 24 hours ago      | Wait until the time that it names                |
| `migration.records_left`       | Some records break a new rule            | Correct those that it names                      |
| `migration.given_out_twice`    | The old version gave out something twice | Move or cancel some of them                      |
| `migration.unsupported_change` | See above                                | Leave it open                                    |
| `cli.wrong_target`             | The name is not that of this database    | Look which one the settings name                 |

## A new version of the framework

The framework has tables of its own, such as those for jobs and members. If a new version needs them changed, `migrate expand` does that too, before your migrations. You write nothing for it, and find no file about it: `plan` and `expand` only say what it is.

On PostgreSQL, `expand` also tells the server once for each table how many records it should count on in a company that is new to it, and has it look at the table. So a record is found quickly right after thousands came in. Reading and writing go on meanwhile.

Until you run `contract`, the version before goes on working beside the new one, and you can go back to it. `contract` then waits until every server has ended what it began before, which takes some seconds. If a new version takes something of yours away, `contract` names it and asks you first. If you skipped a version that is needed in between, `expand` changes nothing and names the one to install first (`migration.version_skipped`).

## Work in a team

- **Commit `migrations/` and never change a file in it.** Every database has to go the same way.
- **Two branches with a migration each:** after the merge, take out your own file that was not run anywhere else, and plan again.
- **`next.json` is only a draft.** Each `plan` writes it anew.

If a database is only on your computer, you can throw it away and begin again.

## PgBouncer

Your app can run behind it. `migrate expand` and `migrate contract` cannot: give them the address of PostgreSQL itself.

**On MariaDB, a program in between has to keep one connection to the server for each connection of the app.** MaxScale does that as long as `idle_session_pool_time` is not set.

**The app looks whether it talks to the server itself.** It asks for the number of its connection, and a program in between shows itself by another number. Only without one does the app keep its settings and prepared statements on a connection, which makes it faster. A program that answers this question itself, with a number of its own, must not be used. We have tried PgBouncer and ProxySQL, and not MaxScale.

**On MariaDB, an app keeps up to 100 prepared statements for each connection.** The server takes 16,382 in all if you say nothing else, and 151 connections, so there is room. If you raise `max_connections`, raise `max_prepared_stmt_count` too. If the server is full, the app goes on without, and the log says `database.names_off`.

## Errors

| `code`                           | When                                                    | What to do                       |
| -------------------------------- | ------------------------------------------------------- | -------------------------------- |
| `migration.missing`              | `schema/` has changed, and there is no migration for it | `plan`, `finish` and `expand`    |
| `migration.not_applied`          | The database is behind the files                        | `expand`                         |
| `migration.confirm_loss`         | Something is taken out, and nobody has said yes         | See [above](#say-yes-to-a-loss)  |
| `migration.unsupported_change`   | It is not possible yet                                  | Take it back, or add a new field |
| `migration.default_for_new_only` | A warning: records from before do not get the default   | Nothing, if they may be empty    |

## Coming from Prisma

| Prisma                              | Here                                                    |
| ----------------------------------- | ------------------------------------------------------- |
| `prisma migrate dev --name add`     | `plan`, `finish --name=add` and `expand`                |
| `prisma migrate deploy`             | `migrate expand`                                        |
| `prisma migrate reset`              | `docker compose down --volumes`, then `up` and `expand` |
| SQL in the file, which you can edit | A description in JSON. You cannot add SQL or code to it |
| `prisma db push`                    | Not there                                               |

## Related

- [Collections and fields](./collections.md)
- [Getting started](../getting-started.md#add-your-data)
- Reference: [`fw-dev migrate`](../reference/cli/migrate.md)
