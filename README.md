# Rioku Frame

An early-stage TypeScript framework. Parts of the core are written and tested, and some packages are still empty.

- **An app** starts on your own computer, keeps its records in PostgreSQL or MariaDB, and answers over HTTP.
- **People** sign up and in with a password. Whoever runs the app makes them members, and roles say what they may do.
- **Later changes:** a new field gets its place in the database, and the records from before stay.
- **A command line** locks an app, checks it, plans and runs its migrations, and starts it. It works only inside a clone.
- **Not yet:** nobody can sign in outside of development, and an app has no pages.

**Begin here:** [start the help desk](./tests/support/first-start/README.md), sign up, and open a ticket.

More, step by step:

- [Your first own route](./docs/guides/your-first-route.md)
- [An example product, for sending invoices](./examples/invoicing/README.md)
- [A first app with plugins](./docs/guides/first-app.md)
- [Describe your data](./docs/guides/describe-your-data.md)
- [Say who may do what](./docs/guides/who-may-do-what.md)
- [Write and run an action](./docs/guides/write-an-action.md)
- [Call your app over REST](./docs/guides/call-your-app-over-rest.md), with the help desk
- [Write a plugin and say what it may do](./docs/guides/plugin-rights.md)

There is no license yet, so you may read this code but not use it. Issues are welcome. Code from outside cannot be
accepted until there is a license.

What is planned, and why: [the plan](./docs/README.md).

## Commands

You need git and Node.js 26.15.1 or a later 26.x. `.node-version` names the exact version.

| Command                          | Does                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `npx --yes pnpm@12.29.0 install` | Installs the tools. Run this first                                                                             |
| `node --run build`               | Compiles every package into its `dist` folder                                                                  |
| `node --run test`                | Runs all tests. Build first                                                                                    |
| `node --run test:part`           | Runs a part of them, such as `TEST_PART=2/3`. CI runs all parts beside each other                              |
| `node --run check`               | Runs everything a pull request must pass, build and tests included. Needs the network and the full git history |
| `node --run test:check`          | Proves on copies of the repository that a failure makes the check fail. CI runs it too                         |
| `node --run test:container`      | Runs every `.container.ts`: tests that end a whole process. Needs podman. CI runs it too                       |
| `node --run test:db`             | Runs every `.db-test.ts` on PostgreSQL 16 and on MariaDB 11.8. Needs podman. CI runs it too                    |
| `node --run fix`                 | Repairs formatting and simple lint errors                                                                      |

## Layout

- `packages/core/`: the fifteen packages of the core. They share one version and are not published.
- `packages/public/`, `packages/capabilities/`, `packages/plugins/`: what others install, the services that a plugin can
  provide, and our own plugins. So far there are `sdk`, what apps and plugins are written with, `testing`, and two
  plugins: `edge-rest` answers over REST, and `auth-better` makes and checks passwords.
- `scripts/check/`: the checks behind `node --run check`.
- `tests/`: tests that look at all packages together.
- `identity.json`: the product name, the npm scope and the command. The check fails when a file shows another one.
