# Stages and exit tests

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it. What exists so far stands in the [README](../README.md), and which specs are agreed and which still wait for a test in [Specs](./specs/README.md).

The first public release follows the third stage, APIs and sign-in. It is an early 0.x release with the APIs, MCP, command line and sign-in, and no admin (EVO-13). Version 1 is complete after the fifth, First apps. Each stage ends when its exit test passes, not on a date.

## Build plan

Each stage names its main parts. The [specs](./specs/README.md) are listed by the same stages, and [some parts of a spec](./specs/README.md#parts-that-come-in-a-later-stage) come in a later one than the rest.

Plugin fields had an early test (Q-FND-2 and Q-DAT-25), and both failed. So a value that a plugin keeps about a record stays in the plugin's own collection ([ADR 3](./decisions/adr/0003-plugin-values-stay-with-the-plugin.md)). Fields that it adds are columns of the same table, at most 20 unless the app says more ([ADR 4](./decisions/adr/0004-added-fields-are-columns-with-a-limit.md)).

1. **Foundation:** schema, actions and capabilities
   - Build the schema source interface with its file source, the compiler that merges all schema files into one model, action definitions and the capability resolver.
   - _Exit:_ two plugins offering the same capability can be swapped by configuration alone.
2. **Data:** databases, access and tenancy
   - Build both engines, migrations, the control plane, workspace scoping, access rules, the design of how layers are stored, giving out a scarce thing only once (allocation), append-only collections and exact decimals.
   - Let an app wait for its database when it starts, and say what a saved change survives there. Compare the speed with code written by hand, and with Payload.
   - Build the first commands: check an app, plan and run its migrations, and start it. A command that deletes something for good runs only after the database that is meant was named.
   - _Exit:_ the conformance and leak tests pass on PostgreSQL, MariaDB and three-node Galera, in shared and isolated modes. Field renames keep their data. Race tests show no double allocation and no lost confirmation. Ledger totals can be rebuilt, and decimals give equal results on both engines.
3. **APIs and sign-in:** surfaces and services
   - Build the edge contract, REST with OpenAPI, MCP, the other commands, authentication, cache, sessions and jobs. Build Better Auth and an outside OpenID Connect provider as two sign-in implementations. Prototype a small gRPC edge to test the contract. Build the approvals plugin with command-line approval.
   - _Exit:_ three replicas survive a rolling deploy under load with no lost jobs and no duplicate effects from idempotent handlers.
4. **Drafts:** drafts and languages in the core, the drafts plugin and a deliberate fork
   - First let the core store, plan and publish layers. Then build the drafts plugin with its policy and workflow, and fork that plugin. Its screens come in First apps, with the slot contract: the rules by which a plugin adds a screen.
   - _Exit:_ neither version needs a core change, and the fork passes the contract tests.
5. **First apps:** three sample applications and the first admin
   - Build small equipment inventory, rental desk and ticketing applications, in that order, with basic admin screens. They test the framework. Build the slot contract, the UI SDK, the screens of the drafts plugin and a small local schema builder with them.
   - _Exit:_ all three run on public interfaces only, and an agent can complete the fixed task set in each. A plugin adds a screen through the slot contract, and the local builder makes a schema change with its migration.
6. **After version 1**
   - Full admin, and the Git writer for the schema builder.
   - The database schema source, then runtime fields. GraphQL and RPC edges, an importer from other content systems and more plugins.
   - Live workspace moves, shard balancing and multi-writer Galera certification.

The three applications stress different parts on purpose. The equipment inventory tests relations, sync and agent work. The rental desk tests allocation, money, outside users and public reads. Ticketing tests workflows, timers, live updates and many people editing the same record.

## Minimum versions

| Platform   | Minimum | Note                                                                                                                                                   |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js    | 26      | [Temporal date types on by default](https://nodejs.org/en/blog/release/v26.0.0)                                                                        |
| PostgreSQL | 16      | Version 15 [ends in November 2027](https://www.postgresql.org/support/versioning/)                                                                     |
| MariaDB    | 11.8    | Use 12.3 for new installs, because it is [supported longer](https://mariadb.org/about/). If version 1 ships after June 2027, the minimum moves to 12.3 |

## Risks and questions

These now have their own pages:

- [Risks](./risks/README.md): the ten that matter most, and the [full register](./risks/register.md)
- [Tests to run](./risks/tests-to-run.md): experiments with pass marks. Those that touch storage, access and jobs belong in the first three stages
- [Questions we answered](./decisions/questions.md): everything settled along the way, with reasons

## General sources

- [MariaDB Galera Cluster known limitations](https://mariadb.com/docs/galera-cluster/reference/mariadb-galera-cluster-known-limitations.md)
- [MariaDB schema upgrades in Galera](https://mariadb.com/docs/galera-cluster/galera-management/general-operations/performing-schema-upgrades-in-galera-cluster.md)
- [Fastify benchmarks](https://fastify.dev/benchmarks/)
