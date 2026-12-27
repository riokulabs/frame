<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev migrate

## migrate plan

Show what changes since the last migration, and write it to migrations/next.json.

```sh
npx fw-dev migrate plan [options]
```

It also writes the names of the collections for TypeScript, to .types. It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.

| Option              | Needed | What it does                                                         |
| ------------------- | ------ | -------------------------------------------------------------------- |
| `--answers <value>` | no     | A JSON file with a yes for each loss, and fill values                |
| `--app <value>`     | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`            | no     | Show this text                                                       |
| `--json`            | no     | Give the answer as one JSON object                                   |

```text
Planned in migrations/next.json:
  add invoice.note (app): instant
```

If something would be lost, it stops with `migration.confirm_loss` and exit code 3, and prints what the file for `--answers` has to hold. In a terminal, it asks you.

## migrate finish

Close the planned migration, so that it can be brought to a database.

```sh
npx fw-dev migrate finish [options]
```

It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.

| Option           | Needed | What it does                                                         |
| ---------------- | ------ | -------------------------------------------------------------------- |
| `--name <value>` | yes    | A short name, such as add-priority                                   |
| `--app <value>`  | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`         | no     | Show this text                                                       |
| `--json`         | no     | Give the answer as one JSON object                                   |

## migrate expand

Bring the finished migrations to the database, and give the account of the app its rights.

```sh
npx fw-dev migrate expand [options]
```

It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names. So expand only an app that you trust. It removes no data.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

Run it before you start the new version of your app. It goes through all migrations that this database has not had. If it is stopped, start it again.

## migrate contract

Finish the migrations in the database, once no older release of the app runs any more.

```sh
npx fw-dev migrate contract [options]
```

New rules become binding, and what was taken out of the app is removed for good. No older release can use the database afterwards. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names. This version cannot make a rule binding or remove something yet: such a migration stays as it is, and it says so.

| Option             | Needed | What it does                                                         |
| ------------------ | ------ | -------------------------------------------------------------------- |
| `--try`            | no     | Show what it would do and what stands in its way. It changes nothing |
| `--target <value>` | no     | The name of the database, without a person, as desk@localhost:5432   |
| `--app <value>`    | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`           | no     | Show this text                                                       |
| `--json`           | no     | Give the answer as one JSON object                                   |

It asks for the name of the database, so that nobody finishes the wrong one. Without a person, give it with `--target`.

## Related

- [All commands](./all.md), exit codes and `--json`
