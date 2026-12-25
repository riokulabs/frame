# Core packages and boundaries

The core is 13 packages in one repository with one version. Plugins never import them. They import only `@riokulabs/frame`, at the addresses that are meant for them, and contracts of others (FND-17).

## Core packages

This refines the earlier package table. New here are `contracts`, `conditions`, `jobs`, `http` and `runtime` (FND-18).

| Package       | Owns                                                                                                                                                     | May import                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| contracts     | Shared types, error codes, core capability interfaces                                                                                                    | Nothing                                               |
| conditions    | Condition format, limits, in-memory evaluation                                                                                                           | contracts                                             |
| schema        | Schema files, merging plugins, the IR                                                                                                                    | `contracts`, `conditions`                             |
| kernel        | Settings, secrets, resolution, lifecycle, registries                                                                                                     | contracts                                             |
| database      | Dialects, pools, SQL for conditions, diffing, migrations                                                                                                 | `contracts`, `conditions`, `schema`                   |
| access        | Policies compiled into conditions and field sets                                                                                                         | `contracts`, `conditions`, `schema`                   |
| data          | All record reads and writes, layers and publishing, allocation, append-only mode, tree paths, commit record, outbox row, record identity, change signals | The above except `kernel`                             |
| actions       | Action pipeline, hooks, states, holds, dry runs                                                                                                          | `contracts`, `conditions`, `schema`, `access`, `data` |
| jobs          | Outbox relay, jobs, timers, batches, budgets, SQL driver                                                                                                 | `contracts`, `database`, `data`, `actions`            |
| control-plane | Workspace directory, placement, members, activation                                                                                                      | `contracts`, `schema`, `data`, `actions`              |
| http          | The handler, our server, limits, health, mounting edges                                                                                                  | `contracts`, `kernel`                                 |
| routes        | Routes in the code of an app: their addresses, who may call them, checked values, answers                                                                | `contracts`, `schema`, `actions`                      |
| runtime       | Wires everything together for each role                                                                                                                  | All core packages                                     |

Three boundaries need care:

- **`data` needs to know where a workspace lives, but `control-plane` uses `data`.** The placement interface sits in `contracts`, and `runtime` connects the two. No import loop results.
- **`kernel` does not know about schema.** It passes schema contributions on as opaque data. The kernel can then be tested alone.
- **`actions` does not call `jobs`.** It writes an outbox row through `data`. `jobs` reads it. This keeps after-commit work durable (BEH-02).

## Public packages

| Package     | For                                   | Notes                                                                   |
| ----------- | ------------------------------------- | ----------------------------------------------------------------------- |
| sdk         | Plugin and application authors        | `definePlugin`, `defineAction`, typed clients. Imports `contracts` only |
| contract-\* | Users and providers of one capability | Types, JSON Schemas and a test suite. No runtime code                   |
| testing     | Everyone                              | Test application, both engines, leak and contract runners               |
| app         | Programs that run an app inside       | `createApp`. Imports `contracts` and `runtime` only                     |
| client      | Outside applications                  | Typed client over the public API                                        |
| cli         | Developers and agents                 | Resolve, build, migrate, inspect                                        |
| upgrade     | Application owners                    | Codemods and upgrade checks (EVO-06)                                    |

## Drivers and plugins in the default set

| Package                       | Provides                | Required                             |
| ----------------------------- | ----------------------- | ------------------------------------ |
| auth-better                   | core.auth               | Yes, or another provider             |
| `files-local`, `files-s3`     | core.files              | One of them                          |
| `cache-memory`, `cache-redis` | core.cache              | No. Memory is the default            |
| search-sql                    | core.search             | No                                   |
| webhooks                      | core.webhooks           | No                                   |
| `edge-rest`, `edge-mcp`       | Entries in `core.edges` | No, but the default set enables both |
| admin                         | Static admin            | No                                   |

Draft screens and workflow, automation, clocks, calendars, record sharing and presence are ordinary plugins. They get no special access. The layers under drafts are in the core.

## Rules for the boundary

Something belongs in the core only if at least one of these is true:

1. A plugin could bypass or weaken it, such as access checks.
2. It must take part in the main transaction, such as the commit record.
3. Every plugin needs the same meaning for it, such as conditions.

Everything else is a plugin. A core package is also merged into its neighbor if nothing else imports it and it has no separate tests.

CI enforces four things: the import table above, no plugin import of a core package, no contract package with runtime code, and no edge import of another plugin. The last point narrows "applications, edges, plugins, core" (FND-06). An edge stands above plugins but reaches them only through the action catalog.

## Names

One `identity.json` holds the product name, npm scope, command, links and logo. The build reads it, so a name change touches one file. The table above has the names inside the repository. On npm, `sdk`, `testing` and `cli` are one package, `@riokulabs/frame`, with the core packed inside, and a contract of ours is an address of it. Examples use `@scope` for the npm scope and `fw` for the command.

## Module format

- ES modules only. One format means one copy of each module and one set of types (FND-17).
- Packages publish compiled JavaScript with type declarations. An app needs no bundler and no custom loader. We bundle: inside `@riokulabs/frame`, each core package is one file, with a source map.
- The `exports` field lists public entry points. Deep imports fail when Node.js resolves them, not only in lint.
- `@riokulabs/frame` is a peer dependency of a plugin, so one copy exists. Startup refuses two majors of it.
- Importing a plugin must have no effects. All work happens in `start` ([RFC 11](../../rfcs/0011-starting-and-stopping.md)).
- Handlers are referenced by module path, so web does not load worker-only code.
- Values passed through capabilities stay plain data where practical. Open handles, class instances and callbacks need a written reason. This keeps separate-process plugins possible later (FND-05).

The separate contract packages follow a proven pattern. [Backstage advises exporting extension points from a separate library package](https://backstage.io/docs/backend-system/architecture/extension-points/) so that modules do not depend on the plugin itself. [Medusa keeps modules from reaching each other's services or data models directly](https://docs.medusajs.com/learn/fundamentals/modules/isolation), and gives replaceability as one reason. Here, all plugins write through `data` in one transaction.

## Depends on

- FND-03: asks for a small core.
- FND-06: sets the dependency direction.
- FND-04: makes contract packages necessary.
- FND-05: explains the plain-data rule.

## Affects

- Every branch: names the package that holds its core part.
- Behavior: jobs start from an outbox row, never from a direct call.
- Tenancy: placement is an interface, so `data` stays independent.
- Developer experience: agents need to learn only `sdk` and contracts.
- Evolution: only the public packages carry promises (EVO-02).
