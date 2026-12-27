# An app, file by file

An app is a folder. You register nothing: a file counts because of the folder that it is in. This is all that there can be, and `create` makes what you need to begin.

```text
my-app/
  schema/        what is saved
  access/        who may do what
  routes/        your own addresses
  services/      code that several of them share
  actions/       changes with a name
  hooks/         code before an action
  jobs/          work that happens later
  features/      any of these together
  migrations/    how the tables change
  tests/
  app.config.json
  plugins.lock.json
  package.json
  tsconfig.json
  .env
```

## Your code

| Folder      | A file in it exports                                 | Page                                                                                 |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `routes/`   | `route`, `around`, `extend`, `replace`, `remove`     | [Routes](./core/routes.md)                                                           |
| `services/` | `service`, `singleton`                               | [Services](./core/services.md), [Clients and secrets](./core/clients-and-secrets.md) |
| `actions/`  | `defineAction`                                       | [Actions](./core/actions.md)                                                         |
| `hooks/`    | `defineHook`                                         | [Hooks](./core/hooks.md)                                                             |
| `jobs/`     | `job`, `on`, `every`                                 | [Jobs](./core/jobs.md)                                                               |
| `access/`   | `defineRole`, `defineRestriction`, `defineAttribute` | [Routes](./core/routes.md#who-may-call-it)                                           |
| `features/` | All of these                                         |                                                                                      |

- **The names of the folders are for people.** Each of them may hold every kind. So you can also put everything about invoices into `features/invoices/`, in as many files and folders as you like.
- **Every export counts, and only exports count.** A file in these folders exports nothing else: a helper beside them is refused with `app.unexpected_file`, so that nothing is taken for a rule that nobody has loaded.
- **Shared functions stand outside,** such as in `lib/dates.ts`. Import them with their ending: `import { nextMonth } from "../lib/dates.ts"`.
- **A file whose name begins with a dot is passed over.**

## Your data

| Folder        | What is in it                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `schema/`     | One file of JSON for each [collection](./data/collections.md), such as `invoice.json`. Tables, types and addresses come from it |
| `migrations/` | One file for each change of the tables. [`migrate`](./data/migrations.md) writes them, and you commit them                      |

## The other files

| File                                   | What it is                                                                                             | In Git |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| `app.config.json`                      | The name of the app, its plugins, and [settings](./reference/settings.md) that are the same everywhere | yes    |
| `plugins.lock.json`                    | Exactly which plugins were found. `npx fw-dev resolve` writes it                                       | yes    |
| `package.json`, `tsconfig.json`        | As in every project with TypeScript                                                                    | yes    |
| `compose.yaml`, `database-accounts.sh` | The database for development, and its three accounts                                                   | yes    |
| `.env`                                 | [Settings](./reference/settings.md) and passwords for this computer                                    | no     |
| `.env.tests.json`                      | The database for tests                                                                                 | no     |
| `.types/`                              | The types of your collections, for the editor                                                          | no     |
| `.run/`                                | What a running app needs, such as the place where `state` asks it                                      | no     |

This is `app.config.json`:

```json
{
  "app": "my-app",
  "plugins": ["@unpublished/edge-rest", "@unpublished/auth-better"],
  "providers": { "core.auth": "@unpublished/auth-better" }
}
```

One [plugin](./plugins/using.md) answers over REST, and one signs people in. `providers` says which plugin does a job that several could do.

## There is no `main.ts`

No code of yours starts the app, and none puts it together. [`dev`](./reference/cli/dev.md) and [`start`](./reference/cli/start.md) load the folders, check that everything fits, connect to the database and listen. If something does not fit, they name every mistake with its file, and the app does not run:

```text
error app.unexpected_file
  This file exports "helper", and no function of the framework gave that, so it would have no effect.
  Where: services/pricing.ts
```

`npx fw-dev check` does the same without starting.

## How large it can grow

A folder for each part of the product keeps an app readable:

```text
features/
  invoices/
    routes.ts
    jobs.ts
    roles.ts
  bookings/
    routes.ts
    pricing.ts
schema/
  invoice.json
  booking.json
```

Files import each other as they need. There are no modules with lists of what they import and export, and no circles that something has to untie.

## Coming from NestJS

| NestJS                                     | Here                              |
| ------------------------------------------ | --------------------------------- |
| `main.ts`, `NestFactory.create(AppModule)` | Nothing                           |
| `app.module.ts`, `@Module({ … })`          | Nothing. The folder is the list   |
| `invoices.module.ts` and its folder        | `features/invoices/`, if you like |
| Entities, or `schema.prisma`               | `schema/`                         |
| `ConfigModule`                             | `.env` and `app.config.json`      |
| `nest-cli.json`, `dist/`                   | Nothing. Node.js runs your files  |

## Related

- [Getting started](./getting-started.md) · [Routes](./core/routes.md) · [Collections and fields](./data/collections.md)
- Reference: [`fw-dev check`](./reference/cli/check.md) · [`fw-dev resolve`](./reference/cli/resolve.md)
