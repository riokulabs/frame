# Rioku Frame

An early-stage TypeScript framework. Parts of the core are written and tested, and some packages are still empty.

- **An app made of plugins** can start and stop. It saves nothing yet, nobody can sign in, and it answers no requests.
- **Saving:** the core can save a new record, on PostgreSQL and on MariaDB, with its author and its history. No app uses
  that yet, and records cannot be changed.
- **REST:** an example, the help desk, takes new records and lets others find and read them. It keeps them in memory, for
  as long as it runs.

What works today, step by step:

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
| `node --run check`               | Runs everything a pull request must pass, build and tests included. Needs the network and the full git history |
| `node --run test:check`          | Proves on copies of the repository that a failure makes the check fail. CI runs it too                         |
| `node --run test:container`      | Runs every `.container.ts`: tests that end a whole process. Needs podman. CI runs it too                       |
| `node --run test:db`             | Runs every `.db-test.ts` on PostgreSQL 16 and on MariaDB 11.8. Needs podman. CI runs it too                    |
| `node --run fix`                 | Repairs formatting and simple lint errors                                                                      |

## Layout

- `packages/core/`: the thirteen packages of the core. They share one version and are not published.
- `packages/public/`, `packages/capabilities/`, `packages/plugins/`: what others install, the services that a plugin can
  provide, and our own plugins. So far there are `sdk`, what apps and plugins are written with, `testing`, and two
  plugins: `edge-rest` answers over REST, and `auth-better` makes and checks passwords.
- `scripts/check/`: the checks behind `node --run check`.
- `tests/`: tests that look at all packages together.
- `identity.json`: the product name, the npm scope and the command. The check fails when a file shows another one.
