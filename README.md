# Rioku Frame

A TypeScript framework for the server side of business apps: many customers, records in a database, roles, and work that goes on in the background. You write routes, services and jobs. Transactions, rights, history and retries are already there, on PostgreSQL or MariaDB.

This route marks an invoice as paid, once, and only for somebody with the right to it:

```ts
import { id, refuse, route } from "@unpublished/sdk";

export const settle = route("POST /invoices/:invoice/settle", {
  params: { invoice: id("invoice") },
  action: "invoice.settle",
  writes: ["invoice"],
  async handle({ params, data }) {
    const { status } = await data.invoice.get(params.invoice, { lock: true });
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(params.invoice, { status: "paid" });
  },
});
```

**Begin here:**

- [Introduction](./site/introduction.md): what it is for, and the same small app in NestJS and here
- [Getting started](./site/getting-started.md): from nothing to an app with data, a route and a test
- [What is not there yet](./site/not-there-yet.md): read it before you plan something with it
- [All pages](./site/sidebar.md)

**It is early.** Nothing is published on npm, so an app runs only inside a clone of this repository. Nobody can sign in outside of development yet, and names can still change.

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

- `site/`: the documentation for whoever builds an app.
- `docs/`: the plan, the decisions and the designs behind the framework.
- `examples/`: whole apps to read and run.
- `packages/core/`: the sixteen packages of the core. They share one version and are not published.
- `packages/public/`: what others install. `sdk` is what apps and plugins are written with, `testing` is for their tests,
  and `app` runs an app inside a program of yours.
- `packages/plugins/`: our own plugins. `edge-rest` answers over REST, and `auth-better` makes and checks passwords.
- `scripts/check/`: the checks behind `node --run check`.
- `tests/`: tests that look at all packages together.
- `identity.json`: the product name, the npm scope and the command. The check fails when a file shows another one.
