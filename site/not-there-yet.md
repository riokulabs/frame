# What is not there yet

Rioku Frame is young. Everything on the other pages works today, and this page has the gaps, so that you find them before you begin and not in the middle of a project.

## You cannot go live with it

- **No release and no license.** The packages are not on npm, and the framework runs only inside a clone of its repository. Without a license you may read the code, but not use it for a product.
- **No promise that names stay.** `@unpublished/…`, `fw-dev`, options and files can still change with every update.
- **No mail is sent.** In development, the window of `dev` shows the code that confirms an address. In production nobody gets that code.
- **Nobody can sign in in production.** The addresses below `/.auth/` answer only in development. On a server, only routes for everybody, signed messages and [jobs](./core/jobs.md) work today.
- **No other way to sign in** than an address and a password: no Google or GitHub, no second factor, no passkeys, no invitations.
- **No container image,** and no guide that leads from your computer to a server. What is there: [settings](./online/settings.md), [a proxy](./online/proxy.md), [logs](./online/logs.md) and [how to see whether it runs](./online/health.md).

## Routes

| Not there                           | What you can do today                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------- |
| <<<<<<< HEAD                        |
| CORS: a web page on another address | Put the page and the app behind one proxy, so that both have one address                                 |
| =======                             |
| Saving in a route for everybody     | A contact form or an order needs an account: a route with `from: "anyone"` only reads, and starts no job |
> > > > > > > origin/main
> > > > > > > | The ID of whoever calls, in a route for members | `createdBy` of what they make, and a [condition in a role](./people/roles.md#only-some-records)          |
> > > > > > > | Uploads and forms                               | Send JSON. Keep a file in a storage of your own, and its address in a `string` field                     |
> > > > > > > | Compressed answers                              | Let the proxy in front compress them                                                                     |
> > > > > > > | WebSockets                                      | [Live updates](./core/routes.md#live-updates), which go from the app to the page                         |
> > > > > > > | OpenAPI, and a client made from it              | Write the types of the answers by hand                                                                   |
> > > > > > > | API versions                                    | Write the version into the address: `"GET /v2/invoices"`                                                 |
> > > > > > > | GraphQL, gRPC, MCP                              | Nothing. HTTP with JSON is the only protocol                                                             |

## Data

| Not there                                                 | What you can do today                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Fields of type `json`, `file`, `secret` or `richText`     | A collection of its own for a list, or `text`                                                                |
| A relation to several records                             | A collection between the two, with one relation to each                                                      |
| SQL of your own, or an ORM beside `data`                  | `find`, `each`, `count` and `sum`                                                                            |
| Changing many records with one call                       | A loop with `each`, and a job for each part of a long list                                                   |
| `add`, which adds to a number in one call                 | [Lock the record, read the number and save the new one](./data/saving.md#count)                              |
| Totals by group                                           | One `sum` for each group                                                                                     |
| Sums, groups and a trial run over REST                    | A route of your own with `sum` and `count`                                                                   |
| A migration that changes records with code                | A new field, a job that fills it, and later a migration that takes out the old one                           |
| A field that becomes `unique` in a collection that exists | A new collection                                                                                             |
| Removing a field or a collection from the database        | It stays there and does no harm, see [Migrations](./data/migrations.md#finish-it)                            |
| Records that all companies share                          | Copy them into each                                                                                          |
| Search in texts                                           | `startsWith` on a field that comes first in an index, or `contains` beside a condition that narrows the list |
| Another database than PostgreSQL and MariaDB              | Nothing                                                                                                      |

## Plugins

| Not there                                                                            | What you can do today                                                  |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| A plugin that listens to events, or works at fixed times                             | A job of the app that runs an action of the plugin                     |
| A hook inside the transaction, or on a changed field                                 | A `before` hook, or a route of the plugin that makes the change itself |
| A [common service](./plugins/capabilities.md) in a route, an action, a hook or a job | A route or an action of the plugin                                     |
| A service of a plugin that the app can use                                           | The same                                                               |
| A plugin that brings roles, restrictions or rules around routes                      | Write them in the app                                                  |
| `fake` for a service of a plugin                                                     | Let the address of the other program be a setting                      |
| Commands, a cache or a store for files from a plugin                                 | Nothing                                                                |

## Everything around it

| Not there                                        | What you can do today                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| A cache, and locks across servers                | A client of your own, such as one for Redis                                                |
| Traces and metrics                               | The [log](./online/logs.md), of the framework and of your own code                         |
| Pages at another address that use the app (CORS) | Put both behind one address, with a [proxy](./online/proxy.md)                             |
| Web pages with components, an admin              | `html` for a simple page, and any framework in the browser beside it                       |
| Generators for a route or a job                  | Copy one from these pages                                                                  |
| Hooks inside an action or on a changed field     | [An event](./core/jobs.md#after-an-event) that starts a job, or the code of your own route |
| A dashboard for jobs                             | [`fw-dev jobs`](./reference/cli/jobs.md)                                                   |

## What comes, and what does not

Most of this is planned before version 1. There is no date.

Planned for later, as plugins: drafts, content in several languages, and an admin. GraphQL, WebSockets, message brokers and more databases are not part of version 1.
