# One app for many companies

> **There is a newer page about this:** [Several companies](../../site/data/companies.md).

An app has one company from its first start, and you never have to think about it. This page is for an app that serves several customers. Each of them is a **workspace**: it has its own records, members and history, and sees nothing of the others.

**Not built yet:** signing up does not make a company. You make each one, and add its first member, with the commands below.

## Switch it on

1. Make another database on the same server, and leave it empty. It gets the list of companies, the accounts of all people and the keys for tokens. The records stay where they are.
2. Name it in the settings, beside the ones that you have:

   ```sh
   APP__CORE__WORKSPACES=many
   APP__CORE__CONTROL_DATABASE_NAME=desk_control
   ```

3. **Stop every server of the app.** The next step refuses to run while one of them lives. One that was killed counts for a minute more.
4. Run `npx fw-dev migrate expand`. If your app had one company until now, its list, accounts and keys move over. The company keeps its ID and is called `default`. Nobody has to sign in again, and every token goes on.

If step 4 is stopped, start it again. Until it has ended, the old state counts, and the app still works with one company.

Stay with the control database with which you began. If you finish with another one, empty the first: it can have a copy of the accounts, with passwords and keys that do not count any more. The app takes only the one with which the switch was finished, and the error names it.

## Make a company

```sh
npx fw-dev workspace create acme
npx fw-dev member add --workspace=acme --address=olga@example.com --roles=core.owner
```

A name has small letters, digits and hyphens, begins with a letter, and has 63 characters at most. If the first command is stopped, run it again with the same name: it goes on where it was. The second one lets in Olga, who has signed up in the app before. Both commands work in production too. But nobody can sign up there yet in this release, so for now the second one is of use only in development. An owner decides what the others may do, and opens no record. If Olga also works with the app, name a role for that behind `core.owner`, with a comma.

## Call it for one company

Your routes stay as they are: `route("GET /projects/:project")` has no company in its address. The request names it:

| How                                                         | Example                                 |
| ----------------------------------------------------------- | --------------------------------------- |
| In front of the address. This always works                  | `GET /w/acme/projects/7`                |
| By the host, with `APP__CORE__WORKSPACE_HOST=*.example.com` | `GET /projects/7` at `acme.example.com` |
| With a token, which belongs to one company                  | `GET /projects/7`                       |

- **All that name one have to agree.** Otherwise the answer is `workspace.not_found`. It is the same for a company that does not exist and for one that the caller is not in, so nobody learns who your customers are.
- **Somebody can be in several companies,** and has in each the roles that they got there.
- **A signed message says in its body for which company it is.** Give `workspace` in `signed`, a function that returns the ID. Without it, an app with many companies does not start if the route has `runsAs`: the address is not signed, so anybody who has a message could send it again for another company.
- **What you keep in memory is shared by all companies.** A `singleton` is made once for the whole app. If you keep something of a customer in it, keep it under the ID of one of their records: no other company has the same one.

A new company is there at once. If somebody asked for its name just before, it can take 5 seconds.

## Give links that lead to the company

```ts
import { html, id, redirect, route } from "@unpublished/sdk";

export const page = route("GET /projects/:project/page", {
  params: { project: id("project") },
  handle: ({ params, linkTo }) => html`<p>Send this to a colleague: ${linkTo(`/projects/${params.project}/page`)}</p>`,
});

export const newest = route("GET /projects/newest", {
  async handle({ data }) {
    const [project] = (await data.project.page({ sort: ["-createdAt"], limit: 1 })).records;
    return project ? redirect(`/projects/${project.id}/page`) : "There is no project yet.";
  },
});
```

- **`linkTo` gives a whole address,** such as `https://app.example.com/w/acme/projects/7/page`. It begins with `APP__CORE__PUBLIC_URL`, and leads to the company of the request, however that was named: also with a token, and after a signed message. If the host named the company, it is `https://acme.example.com/projects/7/page`.
- **`redirect` stays in the company too.** Write the path as your route has it, without `/w/`.
- **A path that you write into a page yourself has no company in it.** `<a href="/projects/7">` leads out of `/w/acme`. Take `linkTo` there.
- Both also work in an app with one company, where they add nothing. So write them from the beginning.

A route and a job have `linkTo`. An action that sends a mail gets the link from the route that began it.

## What changes in an app that you have

Take the [example product for invoices](../../examples/invoicing/README.md), which begins with one company. **Its schema files, roles, routes and tests stay as they are.** This is what you change:

| Where                              | What                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The database                       | One more, empty, with the same owner. For PostgreSQL: `CREATE DATABASE invoicing_control OWNER migrations TEMPLATE template0 ENCODING 'UTF8'`              |
| `.env`                             | `APP__CORE__WORKSPACES=many` and `APP__CORE__CONTROL_DATABASE_NAME=invoicing_control`                                                                      |
| Whoever calls it with a sign-in    | `/w/<name>` in front: `$APP/w/acme/projects/7/summary` and `$APP/w/acme/api/v1/customers`. The addresses below `/.auth/` have none: accounts belong to all |
| Whoever calls it with a token      | Nothing                                                                                                                                                    |
| Paths in pages and mails           | `linkTo`, as above                                                                                                                                         |
| Webhooks that change something     | `workspace` in `signed`                                                                                                                                    |
| A `singleton` that keeps something | It is shared by all companies                                                                                                                              |
| Each new customer                  | `workspace create`, and then `member add` with `--workspace` and `--address`                                                                               |

With MariaDB, make the database with `CREATE DATABASE invoicing_control CHARACTER SET utf8mb4`, and give the account for migrations the same rights as in the first one: `GRANT ALL PRIVILEGES ON invoicing_control.* TO migrations@'%' WITH GRANT OPTION`.

**In a test, each `await app.workspace()` is a company of its own,** also if the app has only one. So you can test today that nobody sees what belongs to another customer. No address has `/w/` there, whatever the settings say.

## What you may meet

| Code                       | What it means                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `migration.still_in_use`   | A server of the app still runs. Stop it, and run `migrate expand` again                              |
| `workspace.list_elsewhere` | The app was switched to many companies, and the settings say `one`, or name another control database |
| `workspace.other_app`      | Two apps name the same control database, or the database with the records had another name before    |
| `workspace.moved_before`   | The database with the records comes from a backup of before the switch. Put back a later one         |

**Back up both databases together.** The one with the records knows the people only by their IDs.
