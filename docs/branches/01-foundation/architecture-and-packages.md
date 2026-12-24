# Architecture and packages

Applications, edges and plugins depend on the core, and the core depends on none of them. Edges import only the SDK and contracts, and reach plugins through the action catalog. CI rejects imports that break these rules.

Applications · Presets of plugins, schemas, actions and screens\
Edges and admin · REST, MCP, GraphQL, RPC and CLI, all running the same actions\
Plugins · Features, authentication, and cache, session, job and storage drivers\
Core · Kernel, schema, actions, data, access and database: enforces workspace and permissions\
Control plane · Directory and identities\
Shared databases · Many workspaces each\
Isolated databases · One workspace each

## Packages

This is a summary. The full list has 12 core packages and adds `contracts`, `conditions`, `jobs`, `http` and `runtime`. It is on the page Core packages.

| Package         | Responsibility                                                               |
| --------------- | ---------------------------------------------------------------------------- |
| `schema`        | Parse schema files and compile the internal model (IR)                       |
| `kernel`        | Configuration, plugin lifecycle and capability resolution                    |
| `actions`       | Define, validate and run actions                                             |
| `database`      | Dialects, query building, diffing and migrations                             |
| `data`          | The only route to records: validation, scoping, concurrency and transactions |
| `access`        | Compile policies into query filters                                          |
| `control-plane` | Workspace directory, placement, members and plugin activation                |
| `edge-*`, `cli` | Generated surfaces. Each network protocol is an optional package             |
| `testing`       | Conformance, leak and capability contract suites                             |

## Runtime roles

One container image runs in three roles. Small installs may run web and worker in one process:

- **web** serves requests and keeps no required state between them.
- **worker** relays outbox entries and runs jobs.
- **migrate** applies schema changes as a separate deploy step.

The admin is a static bundle that uses only the public API, so it can be served from a CDN. It loads plugin screens at run time.

## Base choices

| Area         | Choice                               | Main reason                                                                   |
| ------------ | ------------------------------------ | ----------------------------------------------------------------------------- |
| Server       | Fastify on Node.js                   | Encapsulated plugins and JSON Schema support                                  |
| Queries      | Kysely with our own migration runner | Tables come from runtime schema data                                          |
| Existing CMS | Build our own core                   | Capability swapping and Galera safety must be part of the core from the start |
