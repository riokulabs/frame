# The way to version 1

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it. What exists so far stands in the [README](../README.md), and which specs are agreed and which still wait for a test in [Specs](./specs/README.md).

**The core comes first.** It has to be right, fast and hard to break before anything is built on it. Version 1 is all seven steps: a core alone is no framework that somebody can go live with. Each step ends when what stands under "Done when" is true, not on a date. Steps 1 and 2 overlap where nothing waits, and step 4 begins only when step 2 stands.

The first public release follows signing in, without an admin (EVO-13), and is an early 0.x. In this order, that is after step 6.

## Steps

1. **See and measure what an app does**
   - A log that finds a failure by its number, also for the code of the app. Numbers and traces for each request, question to the database, job and waiting line, through OpenTelemetry. An address that says only that the process lives, so that a lost database does not restart every server.
   - A load test in this repository that anybody can repeat.
   - _Done when:_ one command prints the numbers beside Fastify and NestJS with the same duties, and a slow request shows where its time went.
2. **A foundation that is right**
   - What is dear to change once people have data and code on it. Speed is built in here and not added later: fewer transactions for each request, several processes on one machine, fair turns, and a repeated request that counts once.
   - History and events that do not grow for ever. Own tables that a new release changes without loss, with two releases side by side. Migrations that change records by code, such as splitting a name. What a read promises, also from a copy of the database.
   - _Goals, until step 1 confirms them:_ an open route takes at most twice as long as with Fastify, and a list at most twice as long as the same query by hand. A change costs a third less than today. Each added process brings at least 80 % of the first, until the database is full.
   - _Done when:_ the goals hold on PostgreSQL and on MariaDB, and the check notices a change that makes one clearly worse.
3. **It does not break**
   - Servers that are killed and replaced, a slow and a lost database, two people at the same moment, a cluster that loses a server, the oldest and the newest version of both databases, backup and restore. One security review of the whole core.
   - _Done when:_ both example products run for 24 hours under load on both databases while servers, connections and databases are killed. Nothing is lost, nothing happens twice, and nobody sees what is not theirs.
4. **The core is complete**
   - **Data:** fields with several links, JSON, lists and secrets, own SQL with types and rights, many records in one change, groups in totals, rules between fields. Tables of the app's own ORM beside ours.
   - **Code:** actions, jobs and services know who is asking. Forms and uploads, compression, versions of a route, the OpenAPI description and a typed client that follows from it. Settings, calls to other servers, cache, locks, and live updates for many listeners.
   - **Tests:** replace a service, answer in place of another server, make up records.
   - **Plugins** extend or replace each of these, and add commands. The core gets the places that drafts, languages and an admin need, so that none of them has to change it later.
   - **Commands** that write a route, a service or a job, and a console into the running app.
   - _Done when:_ both example products use every part, and steps 2 and 3 pass again with them.
5. **Good to build on**
   - The documentation as a whole, and every message of an error read by somebody who does not know it.
   - _Done when:_ somebody who knows only the documentation builds an app, tests it, puts it on a server and finds a planted mistake. Then names and forms are settled.
6. **An app goes live**
   - Signing up, signing in and a new password in production, sign-in with Google, a second factor, invitations. Mail with templates. Files on the server and at S3, with the rights of their record. Search in texts, and the app's own texts, dates and amounts in the language of the reader. Webhooks, a container image, and guides for a server and a cloud.
   - _Done when:_ an example runs on the internet with real mail and files, and a security review of the way in passes.
7. **Real apps, then version 1**
   - One app of ours that people really use and one from somebody else, both built with the public packages alone. A security review from outside, the license, the promise of what does not change, and a command that brings an app to the next version.
   - _Done when:_ both have run for a month without lost data, and their upgrade from one release to the next worked.

**Documentation is part of every step.** Nothing counts as built without its page, and every example in it runs as a test.

**Not placed yet:** the MCP server and approvals for what an agent wants to do. They are part of the plan (AIN-01, AIN-02), and no step names them so far.

## After version 1

- **As plugins:** drafts, content in several languages, and the admin with its schema builder ([ADR 13](./decisions/adr/0013-drafts-languages-and-admin-come-later.md)).
- Work that goes on for days, WebSockets, GraphQL and RPC, brokers, and more databases.
- The database schema source, then runtime fields. An importer from other content systems.
- Several database servers for the workspaces of one app, live moves between them, and multi-writer Galera certification.

## What was tried already

Plugin fields had an early test (Q-FND-2 and Q-DAT-25), and both failed. So a value that a plugin keeps about a record stays in the plugin's own collection ([ADR 3](./decisions/adr/0003-plugin-values-stay-with-the-plugin.md)). Fields that it adds are columns of the same table, at most 20 unless the app says more ([ADR 4](./decisions/adr/0004-added-fields-are-columns-with-a-limit.md)).

The framework is tested with two example products: [invoicing](../examples/invoicing/README.md) tests many companies, money and rights, and [tent rental](../examples/tent-rental/README.md) tests giving out a scarce thing only once ([ADR 14](./decisions/adr/0014-two-example-products-then-real-apps.md)).

## Minimum versions

| Platform   | Minimum | Note                                                                                                                                                   |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js    | 26      | [Temporal date types on by default](https://nodejs.org/en/blog/release/v26.0.0)                                                                        |
| PostgreSQL | 16      | Version 15 [ends in November 2027](https://www.postgresql.org/support/versioning/)                                                                     |
| MariaDB    | 11.8    | Use 12.3 for new installs, because it is [supported longer](https://mariadb.org/about/). If version 1 ships after June 2027, the minimum moves to 12.3 |

## Risks and questions

These now have their own pages:

- [Risks](./risks/README.md): the ten that matter most, and the [full register](./risks/register.md)
- [Tests to run](./risks/tests-to-run.md): experiments with pass marks. Those that touch storage, access and jobs belong in steps 1 to 3
- [Questions we answered](./decisions/questions.md): everything settled along the way, with reasons

## General sources

- [MariaDB Galera Cluster known limitations](https://mariadb.com/docs/galera-cluster/reference/mariadb-galera-cluster-known-limitations.md)
- [MariaDB schema upgrades in Galera](https://mariadb.com/docs/galera-cluster/galera-management/general-operations/performing-schema-upgrades-in-galera-cluster.md)
- [Fastify benchmarks](https://fastify.dev/benchmarks/)
