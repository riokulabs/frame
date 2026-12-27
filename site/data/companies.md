# Several companies

An app can serve many customers. Each of them is a workspace, with its own records, members and history, and sees nothing of the others. **Your code stays the same:** there is no condition for the company in any query, because every query has it already.

An app with one company is the same thing with one workspace, so you can switch later.

## In your code

There is nothing to do, except for links. A path that you write by hand leads out of the company. `linkTo` and `redirect` stay in it:

```ts title="routes/links.ts"
import { html, id, redirect, route } from "@unpublished/sdk";

export const shared = route("GET /invoices/:invoice/share", {
  params: { invoice: id("invoice") },
  async handle({ params, data, linkTo }) {
    const invoice = await data.invoice.get(params.invoice);
    return html`<p>Send this to a colleague: ${linkTo(`/invoices/${invoice.id}/share`)}</p>`;
  },
});

export const newest = route("GET /invoices/newest", {
  async handle({ data }) {
    const [invoice] = (await data.invoice.page({ sort: ["-createdAt"], limit: 1 })).records;
    return invoice ? redirect(`/invoices/${invoice.id}/share`) : "There is no invoice yet.";
  },
});
```

Both also work with one company. So write them from the beginning.

- **What you keep in memory belongs to all companies.** A [singleton](../core/clients-and-secrets.md) is made once. If it keeps something of a customer, keep it under the ID of one of their records: no other company has the same one.
- **A job** runs for the company in which it was started, and `every` once for each. `workspace` has the ID.
- **A signed message,** such as from Stripe, has no company in its address that counts. Say with `workspace` in the [route](../core/routes.md#options) for which one it is.

## Test it

In a test, each `app.workspace()` is a company of its own, also if your app has only one:

```ts title="tests/companies.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("nobody sees an invoice of another company", async () => {
  const ana = await (await app.workspace()).member({ roles: ["accountant"] });
  const eve = await (await app.workspace()).member({ roles: ["accountant"] });
  const { id } = await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  assert.equal((await ana.get(`/invoices/${id}/share`)).status, 200);
  assert.equal((await eve.get(`/invoices/${id}/share`)).status, 404);
});
```

## Switch it on

1. Make another database on the same server, and leave it empty. It gets the list of companies and the accounts of all people. The records stay where they are. The account for migrations, which `create` has called `migrations`, needs all rights in it.

   For PostgreSQL, after `docker compose exec database psql --username=postgres`:

   ```sql
   CREATE DATABASE my_app_control OWNER migrations TEMPLATE template0 ENCODING 'UTF8';
   ```

   For MariaDB, after `docker compose exec database sh -c 'mariadb --user=root --password="$MARIADB_ROOT_PASSWORD"'`:

   ```sql
   CREATE DATABASE my_app_control CHARACTER SET utf8mb4;
   GRANT ALL PRIVILEGES ON my_app_control.* TO migrations@'%' WITH GRANT OPTION;
   ```

2. Take the line with `APP__CORE__SIGN_UP_ROLE` out of `.env`. With several companies, nobody gets a role by signing up, and the app does not start with it.
3. Name the new database in `.env`:

   ```sh
   APP__CORE__WORKSPACES=many
   APP__CORE__CONTROL_DATABASE_NAME=my_app_control
   ```

4. Stop every server of the app.
5. Run `npx fw-dev migrate expand`.

If your app had one company until now, it keeps its ID and is called `default`. Nobody has to sign in again. From then on, save both databases together in your backup: the one with the records knows the people only by their IDs.

There is no way back to one company.

## Make a company

```sh
npx fw-dev workspace create acme
npx fw-dev member add --workspace=acme --address=olga@example.com --roles=core.owner,accountant
```

The name has small letters, digits and hyphens, begins with a letter, and has 63 characters at most. The second command lets in Olga, who has signed up before. `core.owner` lets her give roles to others, and `accountant` lets her work with the invoices.

Signing up does not make a company: that takes these commands. One person can be in several companies, with other roles in each.

## Which company a request means

| How                                                         | Example                                      |
| ----------------------------------------------------------- | -------------------------------------------- |
| In front of the address. This always works                  | `GET /w/acme/invoices/newest`                |
| By the host, with `APP__CORE__WORKSPACE_HOST=*.example.com` | `GET /invoices/newest` at `acme.example.com` |
| By a token, which belongs to one company                    | `GET /invoices/newest`                       |

Your routes stay as they are, without `/w/`. The addresses below `/.auth/` have none either: an account belongs to the person, and not to a company.

If two of them name different companies, or there is no such company, or the caller is not in it, the answer is always the same: 404 `workspace.not_found`. So nobody learns who your customers are.

## Settings

| Variable                           | Default | What it does                                               |
| ---------------------------------- | ------- | ---------------------------------------------------------- |
| `APP__CORE__WORKSPACES`            | `one`   | `many` for several companies                               |
| `APP__CORE__CONTROL_DATABASE_NAME` | none    | The second database. Needed with `many`                    |
| `APP__CORE__WORKSPACE_HOST`        | none    | `*.example.com`: the first part of the host is the company |

## Errors

| `code`                                          | When                                                                            | What to do                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------- |
| `workspace.not_found`                           | See above                                                                       | Look at the name, and whether they are a member |
| `migration.not_allowed`, `database.unavailable` | You switch, and the account for migrations has no rights in the second database | Give it those of step 1                         |
| `settings.invalid_value`                        | `APP__CORE__SIGN_UP_ROLE` is still there                                        | Take it out                                     |
| `migration.still_in_use`                        | You switch, and a server still runs. One that was killed counts for a minute    | Stop it, and run `expand` again                 |
| `workspace.list_elsewhere`                      | The app was switched, and the settings say `one` or another database            | Put the settings back                           |
| `workspace.other_app`                           | Two apps name the same control database                                         | Give each its own                               |
| `workspace.moved_before`                        | The records come from a backup of before the switch                             | Take a later backup                             |

## Not there

A database for each company, a server for some of them, and moving a company elsewhere. All companies share one database.

## Related

- [Clients and secrets](../core/clients-and-secrets.md)
- [Jobs](../core/jobs.md)
- Reference: [`fw-dev workspace`](../reference/cli/workspace.md) · [`fw-dev member`](../reference/cli/member.md) · [`fw-dev migrate`](../reference/cli/migrate.md) · [Settings](../reference/settings.md)
