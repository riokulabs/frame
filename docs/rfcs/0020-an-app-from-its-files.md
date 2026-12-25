# RFC 20: An app from its files

Status: accepted

Stories: S-011.1 to S-011.3, S-014.2, S-021.1, S-022.1, S-032.1, S-057.6 (the database)

Decisions used: FND-02, FND-05, FND-07, FND-10, FND-17, FND-21, DAT-01, OPS-01, CON-16, DEV-01

Decisions added or changed: none

## Summary

Until now each part stands alone: loading plugins (RFC 9), the model (RFC 13), the catalog of actions (RFC 14), the database (RFC 16 to 19). `prepareApp` puts them together. It turns the folder of an app into everything that a running app needs, or
gives every problem of each step that could run. It asks no database.

`readModel` is the short way for a migration: the model alone, without running any code. `runApp` (RFC 11) prepares the app, waits until the database fits, and only then starts the plugins.

## Example

```
app.config.json
plugins.lock.json
schema/ticket.json
actions/reply.ts
migrations/20261223090000-first.json
```

`actions/reply.ts` holds what the file gives to the app, and nothing else:

```ts
import { defineAction, flag, target, text } from "@scope/sdk";

export const reply = defineAction("ticket.reply", {
  /* RFC 14 */
});
```

The database stands with the other settings, under the key `core`:

```json
"settings": {
  "core": { "databaseEngine": "postgres", "databaseHost": "db.internal", "databaseName": "helpdesk", "databaseUser": "app", "databasePassword": "env:DB_PASSWORD" }
}
```

One computer uses another server, with `APP__CORE__DATABASE_HOST=localhost`. Started before the migration ran, the app says on standard error, and then waits:

```
waiting migration.not_applied
  20261223090000-first was not applied to this database.
```

Once it was applied, the app starts by itself.

## Rules

### The steps

1. `prepareApp` has seven steps. RFC 22 rule 37 adds `access`, and RFC 37 rule 39 adds `api`, which compares with `api.json`, needs `actions`, and runs only for `check`. Each runs when the steps that it needs had no problem:

   | Step         | What it does                                                                      | Needs                       |
   | ------------ | --------------------------------------------------------------------------------- | --------------------------- |
   | `app`        | Configuration, resolving, keys, lock file: `readApp`                              |                             |
   | `schema`     | Reads the schema files and merges them                                            | `app`                       |
   | `migrations` | Reads `migrations/` and compares it with the model: `readHistory`, `checkHistory` | `schema`                    |
   | `plugins`    | Settings, then the code of the plugins: `loadApp`                                 | `app`                       |
   | `code`       | Loads the files in the folders of rule 11                                         |                             |
   | `tables`     | Makes the tables for the engine (rule 34)                                         | `migrations`, `plugins`     |
   | `actions`    | Makes the catalog                                                                 | `schema`, `plugins`, `code` |

   One exception: if every problem of `actions` is `action.write_not_allowed`, `access` runs too, with the catalog as if the app had said yes. Its problems are added, so the app is asked for everything at once. The app is refused all the same, and nothing of that catalog is kept.

2. When `app` has a problem, no file with code is loaded, also none of the app itself. `code` then counts as not run.
3. With any problem there is no app. The result has the problems in the order of the steps, and the names of the steps that did not run.
4. `readModel` runs the step `app`, then `schema`. It runs no code, and reads no setting and no secret.
5. `readApp`, in `kernel`, is the part of `loadApp` up to the lock file. `loadApp` takes its result as `read` and does not do these steps again. So all steps see the same configuration.

### The model

6. `readSchema` is called for the folder of the app and for the folder of each enabled plugin (RFC 9 rule 25), also of one that provides something and was not chosen.
7. If the files of the app have a problem, those of the plugins are still read, and all problems are given, first those of the app, then by package name. Nothing is merged.
8. Otherwise `mergeSchema` gets them all, with `schema` from the manifest.
9. The warnings of merging are part of the result, also when nothing is wrong. `runApp` does not print them: every process would repeat them at each start.
10. `packages` (RFC 18) holds the key and the package of each enabled plugin.

### The app's own code

11. The files of `actions/`, `hooks/`, `jobs/`, `access/`, `routes/`, `services/` and `features/` are loaded, folder by folder in this order, at any depth, one after another, ordered by their path with `<`. Each file may export every kind of definition, and the names of the folders only help people ([RFC 59](./0059-services-and-the-registry.md)).
12. A file or folder whose name starts with a dot is passed over.
13. A file ends in `.ts`, `.js` or `.mjs`, and not in `.d.ts`. Anything else, a link too, gives `app.unexpected_file`. So a file that nobody loads is not taken for one that counts.
14. Rules 28, 29, 30, 32 and 33 of RFC 9 hold for each file, with the folder of the app in place of that of the plugin, and `app.load_failed` in place of `plugin.load_failed`. If the file ends the process, rule 34 holds in the same way.
15. Each export of a file is one definition, in the order of `Object.keys` of the module, and the function that made it, such as `defineAction` or `defineRole`, marks its kind. An export that is something else gives `app.unexpected_file`, once for each file. What such a function makes while a file is loaded, and no file exports, is a problem too, at that file: `action.invalid_definition`, `action.invalid_hook`, `job.invalid_definition`, `route.invalid`, or `access.invalid_rule` for a role, a restriction or an attribute. Otherwise it would be missing without a word. A definition that two files export is there once, with the first of them. Code that several files share stands outside these folders. A definition that only serves as a template for others is no exception: what they share is a plain object. A definition that the code of a plugin makes, and that is in the list of no enabled plugin, gives `plugin.manifest_mismatch` at the `module` of this plugin.
16. A file without an export gives `app.load_failed`.
17. The app's code is loaded after that of the plugins.
18. A folder `collections/` with anything in it gives `app.unsupported_folder`, until a design says what it does. Otherwise somebody would write a restriction there and believe that it holds.

### Actions of plugins

19. The code of a plugin may have `contributes`, one list with all that it brings, in any order ([RFC 59](./0059-services-and-the-registry.md)). In RFC 9, rule 38 gets this name. Another value there gives `plugin.load_failed`. A plugin that still has `actions`, `hooks` or `jobs` in its code does not start (`plugin.manifest_mismatch`), and the text shows the new form.
20. The manifest may have `actions`, a list with one entry for each, no name twice. An entry is the name, or `{ "name": "csat.close", "writes": ["ticket.priority"], "calls": ["ticket.close"] }`. `writes` and `calls` name what does not belong to the plugin, in the form of the definition, and what is absent is empty. In RFC 9, rule 39 gets this name. Another form gives `plugin.invalid_manifest`.
21. The names in both are the same, in any order, and so are `writes` and `calls` as far as they are not the plugin's own. A list that is absent equals an empty one. A difference gives `plugin.manifest_mismatch`. So the lock file shows a new action in the review, and nobody has to run the code for that.
22. A definition without a readable name is left out of rule 21. It gets its problem in the step `actions`.

### The catalog

23. `makeCatalog` gets the model, the author `app` with the definitions of rule 15, and each enabled plugin with its own.
24. A plugin gets from `mayWrite` what stands under its package name, looked up as an own entry (RFC 14 rules 55 and 56).
25. For a definition of the app, the place in a problem begins with its file: `actions/reply.ts: ticket.reply: writes[1]`. For that, an author in RFC 14 may have `places`, one text for each definition, which stands there in place of the owner.
26. `run` holds the function of each action from code, by the name of the action. It is taken from the definition when the catalog is made, so a later change to the definition has no effect.

### Where the database stands

27. The framework has settings of its own, under the key `core`, which no plugin can have (RFC 9 rule 20). Everything in RFC 10 holds for them: the three places, the checks, the references, the variables such as `APP__CORE__DATABASE_HOST`.
28. These are its settings, beside those of RFC 31 rules 7, 11 and 20:

    | Setting                     | Type                                                    | Meaning                                                                                                          |
    | --------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
    | `environment`               | `string`, one of `development`, `test` and `production` | RFC 26 rule 27. Never from `app.config.json`. Absent: `production`                                               |
    | `databaseEngine`            | `string`, one of `postgres` and `mariadb`               |                                                                                                                  |
    | `databaseHost`              | `string`                                                |                                                                                                                  |
    | `databasePort`              | `integer`, 1 to 65535                                   | Absent: the usual one of the engine                                                                              |
    | `databaseName`              | `string`                                                |                                                                                                                  |
    | `databaseUser`              | `string`                                                |                                                                                                                  |
    | `databasePassword`          | `string`, a secret                                      |                                                                                                                  |
    | `databaseTls`               | `boolean`, by default `true`                            | Whether the connection is encrypted (RFC 26 rule 27)                                                             |
    | `databaseCa`                | `string`, a secret                                      | A reference to the certificate of the authority. Read like a secret, so a file works                             |
    | `databaseConnections`       | `integer`, 1 to 1000                                    | `max` of RFC 16. Absent: 10, or less if many processes share the server (RFC 16 rule 81)                         |
    | `databaseMigrationUser`     | `string`                                                | For migrations under another account (RFC 26 rule 48). Absent: that of the app                                   |
    | `databaseMigrationPassword` | `string`, a secret                                      | The same                                                                                                         |
    | `databaseAppHost`           | `string`                                                | The host of the app's account for RFC 19 rule 52, only on MariaDB                                                |
    | `appKey`                    | `string`, a secret, at least 32 bytes                   | Keys for single purposes are made from it, such as for marks (RFC 27 rule 25). An app with a collection needs it |
    | `bodyLimit`                 | `integer`, 1 to 16777216, by default 1048576            | The most bytes of the body of a request (RFC 36 rule 10)                                                         |
    | `requestsAtOnce`            | `integer`, 10 to 100000, by default 1000                | How many requests one server has in progress at most (RFC 64 rule 18)                                            |
    | `workspaceHost`             | `string`                                                | RFC 36 rule 14                                                                                                   |
    | `workspaceHeader`           | `boolean`, by default `false`                           | RFC 36 rule 14                                                                                                   |

    Each `string` here has `minLength: 1`. The drivers take an empty text for none, and would then use a value from the environment, such as `PGDATABASE`, or their own default.

29. An app whose model has a collection needs `databaseEngine`, `databaseHost`, `databaseName` and `databaseUser`. One that is absent gives `settings.missing`, but not with `outside: false` (RFC 26 rule 18). `loadApp` gets these names as `required`, because `kernel` does not know the model.
30. An app without a collection uses no database. Its settings for one are checked and have no effect. It needs no migration, as long as it has none: `checkHistory` compares a folder without a finished migration with a model without collections. With `outside: false`, an app that has collections and no finished migration yet is no problem either, and neither is one that was only begun: the step `migrations` compares nothing, and the answer names `migrations` under `notChecked` (RFC 26 rule 20). As soon as there is one finished migration, everything is compared, also there. With the option `migrationsIn`, `prepareApp` reads the migrations from that folder instead of the app. Only the kit for tests gives it (RFC 33 rule 8).
31. If the step `schema` has a problem, no name is required.
32. No plugin gets these settings: `ctx.settings` holds those of the plugin alone. `LoadedApp.core` has them.
33. With `only` (RFC 12), no reference under `core` is followed, so an absent secret there is no problem. A check of a plugin needs no password.
34. After the settings, `tablesOf` makes the tables for the engine, with `storedNames` of the history. `keyOf` of these tables goes to `openDatabase`.

### Waiting for the database

35. `runApp` prepares the app. With a problem, it reports and ends as in RFC 11 rule 35.
36. For an app with a database, it then does this, in this order: `openDatabase`, `announce`, `fits` (RFC 19).
37. `migration.not_applied`, `database.unavailable`, `database.busy`, `database.too_slow`, `database.conflict` and `database.outcome_unknown` mean waiting. The last one can come from `announce`, which may be repeated: it writes the same row. It tries again after 1 second, then after twice as long each time, up to 30 seconds. An open database stays open.
38. Any other problem ends the process with a report and exit code 1, such as `migration.release_too_old` or `database.unsupported_server`: waiting cannot help. The row of rule 36 is withdrawn before that, for 1 second at most.
39. While it waits, no plugin is started, and it does not say that it is running.
40. It writes the reason to standard error, once for each change of the code and again after 60 seconds (RFC 54 rule 24), with the word `waiting`. For an error of the server it adds the code of the server, such as `28P01` for a wrong password, and never its text. For a certificate that was not accepted it adds the code of Node.js, such as `SELF_SIGNED_CERT_IN_CHAIN`. Otherwise that would look like a server that is down.
41. A signal while it waits ends the process with exit code 0 (RFC 11 rule 33). The row of rule 36 is withdrawn before that, for 1 second at most.
42. When the database fits, the plugins start as in RFC 11.

### While the process lives

43. From the first `announce` that succeeded until the row is withdrawn, `runApp` calls `announce` every 15 seconds: also while it waits, while the plugins start and while they stop. Otherwise a slow start would look like a release that is gone, and `contract` would remove what it uses. No `announce` runs or begins once the row is being withdrawn. From rule 42 on, each is followed by `fits`, until a stop is asked for. `migration.release_too_old` asks for a stop. The problem stands in the report, and the exit code is 1.
44. Any other answer changes nothing. A database that fails does not end the app (S-052.3).
45. When the last plugin has stopped, or the stop is cut off, the row is withdrawn and the database closed. Both get the time that the stop has left (RFC 11 rules 18 and 23). What is not done then is broken off when the process ends, and is no problem: the row counts as gone after 60 seconds.
46. `onState` (RFC 16 rule 51) writes one line to standard error: that the database no longer works, with its code, or that it works again.

### Warnings at the start

47. Before the plugins start, `runApp` writes a warning to standard error for each of these. It starts all the same:
    - `database.not_encrypted`: `databaseTls` is `false`, and the host is none of `localhost`, `127.0.0.1` and `::1`. It names the place of the `false`, such as `.env`.
    - `database.tls_kept`: a `databaseTls: false` did not count (RFC 26 rule 27). It names the place of the `false` and that of the host. This one is written before the database is opened. So if the server has no encryption and the connection fails, the reason stands right above.
    - `database.certificate_unused`: `databaseTls` is `false`, and there is a `databaseCa`. It has no effect.
    - `database.account_too_strong`: the account may change tables, or do things outside its database.
      - On PostgreSQL it may create something in the schema, owns a table there, also through a role, is a superuser, or is a member of `pg_read_server_files`, `pg_write_server_files` or `pg_execute_server_program`. Each of these counts through a role too, because the account can take the role on with `SET ROLE`.
      - On MariaDB it has `ALTER`, `CREATE` or `DROP` for the database or one of its tables, or `SUPER` or `FILE`. Rights that come through a role or through `PUBLIC` are not seen.
    - `app.release_missing`: in production, the release of the app is not known (RFC 30 rule 7).

48. If the question for `database.account_too_strong` fails, there is none. An app that runs its migrations with the account that it runs with gets this warning at each start: that is what S-057.6 asks for.

### What an author writes with

49. `definePlugin` returns what it gets. It checks nothing and never throws, as `defineAction` (RFC 14 rule 2).
50. `sdk` gives `definePlugin`, `defineAction`, the helpers of RFC 14, `closestName`, with which a plugin suggests the right name for a wrong one, and the types that they need. All of them are in `contracts`, and `sdk` passes them on.

### Where it lives

51. `prepareApp`, `readModel` and `runApp` are in `runtime`. `readApp`, and `loadFiles` for rule 14, are in `kernel`. `loadFiles` stands in the file that loads plugins, the only one that may load a file by its name. `accountProblem` is in `database`.
52. `prepareApp` and `readModel` write nothing: no file, no database, no output.

### Folders with a similar name

53. A folder directly in the app whose name is close to `schema`, `actions`, `access`, `hooks` or `migrations` gives the warning `app.similar_folder`. Close means: the same apart from capital letters, or one letter more, less or different, such as `schemas/` or `action/`. It names the folder and the one that is meant. It comes also when that one is there, because nobody reads the other.
54. `prepareApp` and `readModel` give it after the warnings of merging. It stops nothing, with one exception: a name that differs from the one that is meant in nothing but capital letters, such as `Hooks/`, is a problem of the step `app`, on every system. On a Mac its files would be read and on Linux not, so a guard would be missing there.

## Tables and types

No tables. In `runtime`:

```ts
export type Step = "app" | "schema" | "migrations" | "plugins" | "code" | "tables" | "actions" | "access";
export type AppProblem =
  LoadProblem | ResolveProblem | LockProblem | SchemaProblem | MigrationProblem | DatabaseProblem | ActionProblem;
export interface AppModel {
  readonly model: Model;
  readonly packages: Readonly<Record<string, string>>;
  readonly warnings: readonly (SchemaProblem | LoadProblem)[];
}
export interface PreparedApp extends AppModel {
  readonly app: LoadedApp;
  readonly history: History;
  readonly actions: Actions;
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  readonly database?: Omit<DatabaseOptions, "onState" | "signal">; // absent: rule 30
}
export type Prepared<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly AppProblem[]; readonly notRun: readonly Step[] };

export function prepareApp(appFolder: string, environment?: Environment): Promise<Prepared<PreparedApp>>;
export function readModel(appFolder: string): Promise<Prepared<AppModel>>;
export function runApp(appFolder: string): Promise<never>; // RFC 11
```

In `kernel`:

```ts
export interface ReadApp {
  readonly config: AppConfig;
  readonly resolution: Resolution;
  readonly plugins: readonly {
    readonly name: string;
    readonly key: string;
    readonly folder: string;
    readonly manifest: PluginManifest;
  }[]; // by package name
}
export function readApp(
  appFolder: string,
): Promise<{ ok: true; app: ReadApp } | { ok: false; problems: (LoadProblem | ResolveProblem | LockProblem)[] }>;
// RFC 12, with the fields that this RFC adds:
export interface LoadOptions {
  read?: ReadApp; // not together with `config` or `only`: `loadApp` throws
  required?: readonly string[]; // rule 29
}
export function loadFiles(
  appFolder: string,
  files: readonly string[], // relative to the folder, in the order of loading
  milliseconds?: number, // 10_000
): Promise<{ ok: true; exports: readonly { file: string; value: unknown }[] } | { ok: false; problems: LoadProblem[] }>;
```

In `contracts`:

```ts
// RFC 8 to 11, each with the fields that this RFC adds:
export interface PluginCode {
  contributes?: readonly (ActionDefinition | HookDefinition | JobDefinition)[];
}
export interface PluginManifest {
  actions?: readonly string[];
}
export interface LoadedApp {
  core: Settings;
}
export type AppCode =
  // added to the codes of LoadProblem
  "app.load_failed" | "app.unexpected_file" | "app.unsupported_folder";
export function definePlugin(code: PluginCode): PluginCode;
```

In `database`: `accountProblem(database: Database): Promise<DatabaseProblem | undefined>`. `LockProblem` is the problem of RFC 15. The other types are those of the RFCs that the summary names.

```
packages/core/runtime/src/
  index.ts
  prepare/  prepare.ts  read-model.ts  own-code.ts  catalog.ts  database-options.ts
  run/      run.ts  wait.ts  report.ts
```

## Errors

| Code                          | When                                     | `where`                            | `fix`                                                                                  |
| ----------------------------- | ---------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| `app.load_failed`             | Rules 14 and 16                          | The file, from the app's folder    | By reason, as `plugin.load_failed`. For rule 16: export a definition, or move the file |
| `app.unexpected_file`         | Rules 13 and 15                          | The file                           | Move it out of the folders of rule 11, or write it with the function for its kind      |
| `app.unsupported_folder`      | Rule 18                                  | The folder                         | This version of the framework does not read it. Take it out                            |
| `app.similar_folder`          | Rule 53, a warning. A problem by rule 54 | `<folder>/`                        | Rename it, or choose a name that is not so close                                       |
| `app.release_missing`         | Rule 47, a warning                       | `package.json`                     | Give it a `version` that fits RFC 30 rule 7                                            |
| `database.not_encrypted`      | Rule 47, a warning                       | `settings["core"]["databaseTls"]`  | Take `databaseTls` away, or connect on the same computer                               |
| `database.tls_kept`           | Rule 47, a warning                       | `settings["core"]["databaseTls"]`  | Set `databaseTls` in the same place as the host, or take it away                       |
| `database.certificate_unused` | Rule 47, a warning                       | `settings["core"]["databaseCa"]`   | Take `databaseTls` away, so that the certificate is checked, or take `databaseCa` away |
| `database.account_too_strong` | Rule 47, a warning                       | `settings["core"]["databaseUser"]` | Use an account with the rights of RFC 19 rules 52 and 53                               |

All other codes come from the RFC of their step, unchanged.

## Security and tenancy

- **Who may do this:** whoever can change the app's files or its environment. No request reaches it.
- **A stranger's app:** `readModel` runs none of its code. `prepareApp` runs all of it.
- **The password** is a `Secret` from the first moment. It goes to `openDatabase` alone and stands in no report. A plugin does not get it from us, but can read the environment itself (FND-05).
- **What the server says** can hold an account or an address, so rule 40 shows only its code.
- **No silent gap:** a file, folder or field that would have no effect is refused (rules 13, 18, 21). That matters most for `access/`.
- **An account that is too strong** makes a fault in a statement worse than it has to be. The warning does not see rights that an account on MariaDB has only through a role.
- **Two at once:** many processes prepare the same app at the same time. None writes, so none disturbs another. Each has a row of its own.
- **A crash halfway:** before rule 36, nothing is left behind. After it, a row that counts as gone after 60 seconds.
- **Workspaces:** nothing here belongs to one. A database for one workspace alone (S-028) is not opened here and never keeps the app from starting.

## What we did not choose, and why

| Alternative                                              | Why not                                                                                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A name `database` in `app.config.json`                   | It reads well. But then it needs its own variables, checks and references beside those of RFC 10, and two ways to write a secret               |
| One address, such as `postgres://app:secret@db/x`        | Everybody knows it. But the password stands in the middle of an ordinary text, and is printed with it                                          |
| Ending when the database is not there                    | Less code, and most tools start a process again. But it then looks like a faulty release, and S-014.2 says that it waits                       |
| Stopping at the first step that fails                    | Shorter. But a mistake in a schema file would hide one in an action, and each needs a run of its own (S-032.1)                                 |
| Finding actions by one list in a file `actions/index.ts` | No search through a folder. But whoever forgets a line there has an action that does not exist, and nothing says so                            |
| Passing over exports that are no action                  | Helpers could stand beside an action. But a definition that was built wrongly would vanish without a word                                      |
| Running migrations when the app starts                   | One step less for a small app. But the app then needs an account that may change tables, and several processes would start it at once (OPS-01) |

## Left out

- How an action runs. It gets `actions`, `run` and the open database.
- What `collections/` holds.
- The commands that plan and run migrations, lock an app and check one, with the way to check without values from outside (S-032).
- The development database, which follows each change without a finished migration (DEV-06). Until then a migration has to be finished before the app starts.
- Several roles of a process (FND-02), health over HTTP, and logs in a fixed form.
- Running for trying out or for real, and what stops an unsafe start (S-057.5). It comes with the first address at which an app answers. Those checks then belong to the step `plugins`, with the settings.
- Building the manifest from the code.
- Databases for one workspace alone (S-028).

## How to test it

Small apps in a temporary folder, as for RFC 9. A database only for rules 36 to 48, on both engines.

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5   | A mistake in a schema file, one in a plugin's code and one in an action's file: all three, in the order of the steps, and `notRun`. A plugin with no yes at all: one start names what both `mayWrite` and `mayUse` need, and with only `mayWrite` missing it is still refused. A wrong configuration: no file was written. `readModel` for an app whose code would write a file, and whose secret is absent |
| 6 to 10  | A plugin that was not chosen brings a collection. Mistakes in the files of the app and of two plugins                                                                                                                                                                                                                                                                                                       |
| 11 to 18 | Two files in subfolders, one with two exports. A link, a `README.md`, a `.d.ts`, a file with only a type, an export that is a number, `process.exit(0)`. An empty `collections/`, and one with a file                                                                                                                                                                                                       |
| 19 to 26 | An action only in the code, only in the manifest, in both in another order. `mayWrite` for another package with the same key. A definition that changes its `run` afterwards                                                                                                                                                                                                                                |
| 27 to 34 | Each place of a value. No host with and without a collection. A wrong password reference with `only: []`. A plugin that asks its settings for `databaseHost`. An empty `databaseName`, `databaseHost` and `databaseUser`, with `PGDATABASE`, `PGHOST` and `PGUSER` set: refused                                                                                                                             |
| 35 to 42 | The app starts first, then the database, then the migration: it runs without a new start, and wrote each reason once. A signal at each of the three moments. A wrong password: the code, and no account. A certificate that is not accepted: its code. A connection that breaks while `announce` saves: it goes on waiting. A release that is too old: no row is left                                       |
| 43 to 46 | Contracting for a newer release while the app runs: it ends with 1. Seven plugins that start slowly, longer together than a row counts: `contract` still sees the release. The database is stopped for a minute: the app goes on                                                                                                                                                                            |
| 47, 48   | An ordinary account, one that owns a table, one that owns it through a role, one that may only create, a superuser, a member of `pg_read_server_files` through another role, and on MariaDB one with `ALTER` for one table, with `CREATE` for everything, with all rights for another database, and with `FILE`. A `databaseCa` beside `databaseTls: false`                                                 |
| 49, 50   | A plugin in a package of its own compiles against `sdk` alone                                                                                                                                                                                                                                                                                                                                               |

**Tried so far:** the questions of rule 47 on PostgreSQL 16 and MariaDB 11.8, with eight and nine accounts. A right that an account on MariaDB has only through a role does not show.

The times of rules 37, 41 and 43 are arguments of an inner function, so tests do not wait for them. `runApp` offers no way to change them.

## Changes

- 2026-12-23, rule 50: `closestName`, for RFC 37 rule 6.
- 2026-12-23, rule 15: a template, and a plugin that forgets to list what it made. Rule 28: three settings of RFC 36.
- 2026-12-23, by RFC 37: the step `api` in rule 1.
- 2026-12-23, by RFC 23: `hooks/` is a folder of the app, loaded like `actions/`, and the manifest of a plugin may have `hooks` (rules 16 to 19 and 52 there).
- 2026-12-23, by RFC 31: rule 28 names `publicUrl`, `host`, `port` and five settings that allow a risk. `loadApp` calls `isSafe` between the settings and the code.
- 2026-12-23, rules 53 and 54: a folder with a similar name, such as `schemas/`, gives a warning. Nothing in it is read, and nobody was told.
- 2026-12-23, rules 1 and 54: one start asks the app for every yes, and a folder such as `Hooks/` stops it.
- 2026-12-23, by RFC 30: in production, what rules 40, 46 and 47 write is an entry of the log.
- 2026-12-23, by RFC 33: `prepareApp` has a third argument with more roles, only for tests, and gives `plugin.unsupported_database`. `runApp` puts the app together with `openApp`.
- 2026-12-23, by RFC 26: an account for migrations in rule 28, in place of `databaseAppUser`.
- 2026-12-23, by RFC 26: `environment` in rule 28.
- 2026-12-23, by RFC 27: `core.appKey` in rule 28.
- 2026-12-23, rule 15: an action or a hook that is made and not exported is a mistake, as in RFC 22 rule 1.
- 2026-12-23, rules 20 and 21: the manifest says what an action writes and calls outside its plugin. A new version could write one more field of the app, and the lock file showed only the new version number.
- 2026-12-23, rules 29 and 30: an app can be checked before it has a database and a first migration. Only its start needs them. Without that, the first steps of the guides failed.
- 2026-12-23, rule 47: the warning about a connection without encryption names the place of the `false`, and a new one says that a `false` did not count. Otherwise somebody looks for the fault in the certificate.
- 2026-12-24, by RFC 54, rule 40: the reason comes again after 60 seconds.
- 2026-12-24, rule 30: `migrationsIn`. Rule 47: rights through a role, and the warning for a release that is not known.
- 2026-12-24, by RFC 16 rule 81: `core.databaseConnections` has no default. Otherwise nobody can tell whether it was chosen.
- 2026-12-24, by RFC 59, rules 11 and 15: every folder with code takes every kind, also `services/` and `features/`, and one search finds what would have no effect. Until now a role in `actions/` stopped the start, and a restriction in `features/` was lost without a word.
- 2026-12-25, by RFC 59, rule 19: one list `contributes` in the code of a plugin. The manifest keeps a list for each kind.
