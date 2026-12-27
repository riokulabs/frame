# Settings and secrets

A setting is a value that differs from one computer to the next: the database, the port, the address of the app. In development they stand in `.env`, which `create` has written. A server gets them as variables:

```sh
APP__CORE__ENVIRONMENT=production
APP__CORE__PUBLIC_URL=https://desk.example.com
APP__CORE__HOST=127.0.0.1
APP__CORE__PORT=3000
APP__CORE__PROXIES=["127.0.0.1"]
APP__CORE__APP_KEY=env:APP_KEY
APP__CORE__DATABASE_ENGINE=postgres
APP__CORE__DATABASE_HOST=db.internal.example.com
APP__CORE__DATABASE_NAME=desk
APP__CORE__DATABASE_USER=app
APP__CORE__DATABASE_PASSWORD=env:DATABASE_PASSWORD
```

Then `npx fw-dev start` runs the app. **You cannot go live with it yet,** and nobody can sign in there: see [what is not there yet](../not-there-yet.md#you-cannot-go-live-with-it).

## Where a setting can stand

The first place that has it counts:

| Place                                         | For                                                     |
| --------------------------------------------- | ------------------------------------------------------- |
| A variable, `APP__CORE__PORT=8080`            | A server                                                |
| `.env` in the folder of the app               | Your own computer. Git leaves it out                    |
| A file of JSON that `APP_SETTINGS_FILE` names | A server that gets files and no variables               |
| `app.config.json`, below `settings`           | What is the same everywhere, such as the size of a body |

```json
{ "settings": { "core": { "bodyLimit": 4000000 } } }
```

**If a variable or the file of `APP_SETTINGS_FILE` says `production`, `.env` is not read at all.** So a file that was copied by mistake changes nothing on a server.

A name in a variable is `APP__`, the part, `__` and the setting in capital letters: `bodyLimit` of `core` is `APP__CORE__BODY_LIMIT`. A list is written as JSON.

## Secrets

A password is never written into a setting. Write where it stands:

| You write                    | The app reads                                                           |
| ---------------------------- | ----------------------------------------------------------------------- |
| `env:DATABASE_PASSWORD`      | This variable                                                           |
| `file:/run/secrets/database` | This file, with its full path, such as a secret of Docker or Kubernetes |

A password in the wrong place is refused, and the message does not show it. No secret gets into the log or an answer.

Your own code gets its secrets in the same way, with [`singleton`](../core/clients-and-secrets.md). Do not read `process.env` yourself: then nobody notices that a value is missing until a customer does.

## What production needs

| Setting                                                          | Variable                       | What to write                                                                        |
| ---------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| `environment`                                                    | `APP__CORE__ENVIRONMENT`       | `production`. It counts too if it is missing                                         |
| `publicUrl`                                                      | `APP__CORE__PUBLIC_URL`        | The address that people see, with `https://`                                         |
| `host`                                                           | `APP__CORE__HOST`              | `127.0.0.1` if the [proxy](./proxy.md) is on this computer, `0.0.0.0` in a container |
| `appKey`                                                         | `APP__CORE__APP_KEY`           | Where the key stands. Make it with `openssl rand -base64 32`                         |
| `databaseEngine`, `databaseHost`, `databaseName`, `databaseUser` | `APP__CORE__DATABASE_…`        | The database                                                                         |
| `databasePassword`                                               | `APP__CORE__DATABASE_PASSWORD` | Where the password stands                                                            |

- **What is missing is named at the start,** all at once, and the app does not run.
- **The connection to the database is encrypted,** unless you write `APP__CORE__DATABASE_TLS=false`. Only do that for a database on the same computer.
- **All servers of an app need the same `appKey`.** If it changes, everybody has to sign in again.

**Development has to be said.** Only `APP__CORE__ENVIRONMENT=development` opens what is meant for your own computer, such as the link of `dev`. It has to stand in the same place as the host and the name of the database. Otherwise the app takes itself for one in production. So a real database that somebody sets for a moment is never treated as a toy.

## Two accounts for the database

The app opens the database with an account that can read and write records, and change no table. Migrations need another one, which only the commands get:

```sh
APP__CORE__DATABASE_MIGRATION_USER=migrations
APP__CORE__DATABASE_MIGRATION_PASSWORD=env:DATABASE_MIGRATION_PASSWORD
```

Give these two only to the step that runs [`migrate expand`](../data/migrations.md), before the new version starts.

## Errors

| `code`                     | When                                                         | What to do                              |
| -------------------------- | ------------------------------------------------------------ | --------------------------------------- |
| `settings.missing`         | A setting that has to be there is nowhere                    | Set the variable that the message names |
| `settings.invalid_value`   | The value has another form                                   | The message says what is possible       |
| `settings.unknown`         | No setting of the app has this name                          | Correct the name, or take it out        |
| `security.unsafe_start`    | In production, the key or the address is missing or not safe | Do what the message says                |
| `settings.file_not_loaded` | The file of `APP_SETTINGS_FILE` cannot be read               | Look at the path and the rights         |

## Coming from NestJS

| NestJS                                       | Here                                            |
| -------------------------------------------- | ----------------------------------------------- |
| `ConfigModule.forRoot({ validationSchema })` | Nothing. Each setting is checked at the start   |
| `config.get("DATABASE_HOST")`                | The framework reads its own. Yours: `singleton` |
| `app.listen(3000)` in `main.ts`              | `APP__CORE__PORT`, and `start`                  |
| `NODE_ENV=production`                        | `APP__CORE__ENVIRONMENT`. `NODE_ENV` has no say |

## Related

- [Behind a proxy](./proxy.md) · [Logs](./logs.md) · [Is it running?](./health.md)
- Reference: [Settings](../reference/settings.md)
