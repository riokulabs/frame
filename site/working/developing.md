# Developing

```sh
npx fw-dev dev
```

`dev` runs the app while you work on it, and starts it again after each saved file. Until the new one is ready, the old one answers. So no request fails because you have just saved.

```text
my-app 0.1.0, framework 0.0.0, in development
Database: PostgreSQL 16.15, my_app@localhost:5432
Plugin: auth-better 0.0.0
Plugin: rest 0.0.0
Everybody who reaches this app can sign up: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/your-link-has-other-letters
my-app is running at http://localhost:3000, after 1.4 seconds
```

The first lines say what runs. After a saved file, they come again only if one of them has changed.

Open the link once. It puts a cookie into your browser, and without that everybody hears only `ready`. The database has to run already: `docker compose up --detach --wait`.

## What the window shows

**A line for each request,** once its answer is over:

```text
09:14:46  GET  /invoices/:invoice  member:01a2b68e-…  200  5 ms  8b2b31d4…
09:14:47  GET  /invoices/unpaid  nobody  401 auth.required  1 ms  b663eae7…
```

That is the time, what was asked for, who asked, the status with the code of the error, how long it took, and the number of the request. The caller of a failed request has the same number. What somebody typed is not in the line: a route has its address as you wrote it.

**An error in your code,** with the file, the line and the text of the error:

```text
error system.unexpected
  The route GET /report had an error that nobody caught. It was in the request 8b598de7….
  Where: routes/report.ts:3:20
  Fix: look at these places. The app goes on.
  The error says: The printer does not answer.
```

**How each [job](../core/jobs.md) ended,** what you print with `console.log`, and in place of a mail its text with the code or the link in it.

## A file with a mistake

```text
09:14:46  routes/report.ts
error app.load_failed
  the error says: Expression expected
  Where: routes/report.ts, file:///…/my-app/routes/report.ts:4
  Fix: if a package is missing, install it. Otherwise correct the file.
09:14:47  The app answers as before.
```

Correct it and save. If no app runs any more, the next saved file starts one.

`dev` starts again for each `.ts`, `.js` and `.json` file of the app, and for `.env`. It does not for `tests/`, `node_modules/`, `dist/`, and whatever begins with a dot. If your code writes files, let it do so into such a folder.

## After a change in `schema/`

The tables have to follow. `dev` never changes them, and tells you what is missing:

```sh
npx fw-dev migrate plan
npx fw-dev migrate finish --name=what-has-changed
npx fw-dev migrate expand
```

The app goes on by itself after the last one. [Migrations](../data/migrations.md) has the details.

## Types in the editor

`data.invoice` has its types from the files in `schema/`. They stand in `.types/app.d.ts`, which `dev`, `resolve` and `migrate plan` write. Git leaves the folder out. After a clone, or if the editor does not know a new field:

```sh
npx fw-dev types
```

Node.js runs the TypeScript files as they are, and looks at no type. So let the compiler do that, in the editor and before each commit:

```sh
npx tsc
```

Your own imports need the ending `.ts`: `import { mail } from "../services/mail.ts"`. What Node.js cannot leave out is not possible, such as `enum` and decorators.

## Before a commit

```sh
npx tsc
npx fw-dev check
npm test
```

`check` looks whether everything fits together, in a second and without a database: names that do not exist, a right that no role has, two routes with one address. It also lists the routes that are open to everybody, and says when each [work at a fixed time](../core/jobs.md#at-fixed-times) runs next. A warning does not make it fail.

`npx fw-dev routes` lists every route and who may call it.

## With a debugger

The app is an ordinary program of Node.js, and `dev` hands the debugger on to it. Leave out `npx` here, because it would take the debugger for itself:

```sh
NODE_OPTIONS=--inspect node_modules/.bin/fw-dev dev
```

Then connect your editor to port 9229. In a clone of the framework, the command is in the `node_modules/.bin/` of the clone. After a saved file, the new process has the same port. Let your editor connect again by itself, if it can.

## If something goes wrong

| You see                         | What to do                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `ready` in place of the answer  | Open the link of `dev` in this browser                                                           |
| `cli.busy`                      | `dev` runs in this folder already. Use its window, or stop it there with Ctrl+C                  |
| `cli.production_target`         | The settings do not say `development`. Look at `APP__CORE__ENVIRONMENT` in `.env`                |
| `waiting migration.not_applied` | `npx fw-dev migrate expand`                                                                      |
| `waiting database.unavailable`  | Start the database                                                                               |
| `dev.file_slowed`               | A file is written again and again. Let your editor save less often, or write that file elsewhere |

## Coming from NestJS

| NestJS                                      | Here                                                        |
| ------------------------------------------- | ----------------------------------------------------------- |
| `nest start --watch`                        | `npx fw-dev dev`                                            |
| `nest build`, `dist/`                       | Nothing. Node.js runs your files                            |
| `nest generate`                             | [Not there yet](../not-there-yet.md). Copy from these pages |
| An error of a missing provider at the start | `npx fw-dev check`, without a start                         |

## Related

- [Tests](./tests.md) · [Errors](./errors.md) · [Getting started](../getting-started.md)
- Reference: [`fw-dev dev`](../reference/cli/dev.md) · [`fw-dev check`](../reference/cli/check.md) · [`fw-dev migrate`](../reference/cli/migrate.md) · [`fw-dev routes`](../reference/cli/routes.md) · [`fw-dev types`](../reference/cli/types.md)
