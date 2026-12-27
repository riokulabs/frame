# Finish a migration

> **There is a newer page about this:** [Migrations](../../site/data/migrations.md).

This page says how the second part of a migration works, and what it cannot do yet. You need an app whose migrations are in a
database already ([Your first route](./your-first-route.md) shows how).

## Why there are two parts

While you bring out a new release, servers of the old one still run. So a change of your data comes in two parts:

1. `migrate expand` adds what is new. Both releases work with the database.
2. `migrate contract` finishes the migration, once no server of the old release runs any more. New rules become binding, and what
   you took out of the app is removed.

After the second part, **no older release can use this database.** If you may want to go back to the old release, wait with it.

## See what is open

```sh
npx fw-dev migrate contract --try
```

This only looks, and changes nothing. For each migration that is not finished, it shows:

- which fields become required or unique, and what is never given out twice from then on (`takes`)
- how many records are still empty and will be filled
- what is removed for good
- what stands in its way at this moment

It does not count what the old release gave out twice. Only the command without `--try` does.

## Finish it

```sh
npx fw-dev migrate contract
```

The command shows the same, and then asks for the name of the database, such as `desk@db.example.com:5432`. Type it as it stands
there. `yes` is not enough, so that nobody finishes a migration in the wrong database.

In a script nobody can type. There, give the name with `--target`:

```sh
npx fw-dev migrate contract --target=desk@db.example.com:5432
```

A variable, a file or text through a pipe never counts as a yes.

If several migrations are open, the oldest goes first. The command stops at the first one that has to wait, and says why.

## If it says no

Before the first rule becomes binding, a no changes nothing, and the old release can go on. After that, no older release can start any more. The next run goes on where this one stopped.

| Code                           | What it means                                    | What to do                                                                |
| ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------- |
| `migration.still_in_use`       | A server of an older release still runs          | Stop it. One that was killed counts for a minute more                     |
| `migration.too_early`          | The first part is less than 24 hours old         | Wait until the time that it names                                         |
| `migration.records_left`       | Some records break a new rule                    | Correct the records that it names, and start again                        |
| `migration.given_out_twice`    | The old release gave out something twice         | Move or cancel some of these records, and start again                     |
| `migration.unsupported_change` | This version of the framework cannot do it yet   | Leave the migration as it is. The app works, and the old data stays there |
| `cli.wrong_target`             | The name is not that of the database of this app | Look which database the settings of the app name                          |
| `cli.missing_value`            | Nobody typed the name, and `--target` is missing | Run it in a terminal, or add `--target`                                   |
| `cli.busy`                     | Another run is changing the database             | Wait until it has ended                                                   |

If the command was killed, start it again.

If an old server crashed, the command first watches for a minute whether it comes back. It says nothing during that time.

## If PgBouncer stands before the database

A program such as PgBouncer can share a few connections of PostgreSQL between many transactions. **Your app can run behind it. The commands `migrate expand` and `migrate contract` cannot:** give them the address of PostgreSQL itself.

The app sends its settings with each transaction. A migration sets them for a whole connection, such as how long it waits for a table. In between, they would get lost, and stay on a connection that others get.

Both commands warn with `migration.shared_connection` if such a program stands in between. They stop with the same code once they notice that it shares their connection. What was finished stays, and the next run goes on there. **If they do not stop, that is no proof that all is well:** while the program has little to do, a command can get the same connection each time.

## What does not work yet

**Removing** a field or a collection from the database gives `migration.unsupported_change`. Such a migration stays open as a whole, also with its new rules, and every later one waits behind it. So put a new rule and a removal in two migrations, the rule first.
