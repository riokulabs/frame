# RFCs

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it.

These RFCs describe the framework by building one small app with it: a ticketing system with a survey plugin. The other pages say what was decided and why. These say what you would write, what is stored and what happens.

## Read in this order

<<<<<<< HEAD

| Page                                                                                | Answers                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Worked example                                                                      | What happens, start to finish, when a ticket is closed?                              |
| Glossary                                                                            | What does each word mean?                                                            |
| [RFC 1](./0001-schema-files.md): Schema files                                       | What do I write to describe my data?                                                 |
| [RFC 2](./0002-database-tables.md): Database tables                                 | Where is it stored?                                                                  |
| [RFC 3](./0003-actions.md): Actions                                                 | How does a change run?                                                               |
| [RFC 4](./0004-access-rules.md): Access rules                                       | Who may do what?                                                                     |
| [RFC 5](./0005-plugins.md): Plugins                                                 | How is it extended?                                                                  |
| [RFC 6](./0006-rest-mcp-and-errors.md): REST, MCP and errors                        | How do others talk to it?                                                            |
| [RFC 7](./0007-history-events-jobs.md): History, events, jobs                       | What happens after the save?                                                         |
| [RFC 8](./0008-capabilities-and-the-resolver.md): Capabilities and the resolver     | Which plugin provides a service, and how do others call it?                          |
| [RFC 9](./0009-loading-an-app.md): Loading an app                                   | How does an app get from its configuration to running plugins?                       |
| [RFC 10](./0010-settings-and-secrets.md): Settings and secrets                      | What can a plugin be told from outside, and how does a password stay secret?         |
| [RFC 11](./0011-starting-and-stopping.md): Starting and stopping                    | In which order do plugins start and stop, and how long may it take?                  |
| [RFC 12](./0012-contract-runs.md): Contract runs                                    | How do you know that a provider does what its capability promises?                   |
| [RFC 13](./0013-schema-files-and-the-model.md): Schema files and the model          | How do many schema files become one checked model?                                   |
| [RFC 14](./0014-action-definitions-and-the-catalog.md): Action definitions          | What does an action accept and promise, and who checks that?                         |
| [RFC 15](./0015-the-lock-file.md): The lock file                                    | How does an app run only as it was agreed to?                                        |
| [RFC 16](./0016-connections-and-transactions.md): Connections and transactions      | How does code reach the database, and what happens when something fails?             |
| [RFC 17](./0017-from-the-model-to-tables.md): From the model to tables              | Which tables, indexes and foreign keys does a model get?                             |
| [RFC 18](./0018-planning-a-migration.md): Planning a migration                      | What will change in the database, and who agreed to each loss?                       |
| [RFC 19](./0019-running-a-migration.md): Running a migration                        | How do the tables change while people work?                                          |
| [RFC 20](./0020-an-app-from-its-files.md): An app from its files                    | How do schema, actions, plugins and the database become one running app?             |
| [RFC 21](./0021-conditions.md): Conditions                                          | How does one say which records fit, and get the same answer everywhere?              |
| [RFC 22](./0022-access-rules.md): Access rules                                      | Who may see and change what, and how does one rule answer it everywhere?             |
| [RFC 23](./0023-running-an-action.md): Running an action                            | What happens from a request to its answer, and who may join in?                      |
| [RFC 24](./0024-saving-records.md): Saving records                                  | How is a record changed, and what is kept of it?                                     |
| [RFC 25](./0025-deleting-restoring-and-history.md): Deleting, restoring and history | How is a record deleted and brought back, and who can see what happened?             |
| [RFC 33](./0033-testing-an-app.md): Testing an app                                  | How does one show that both databases give the same answers, and that nothing leaks? |
| =======                                                                             |
| Page                                                                                | Answers                                                                              |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------         |
| Worked example                                                                      | What happens, start to finish, when a ticket is closed?                              |
| Glossary                                                                            | What does each word mean?                                                            |
| [RFC 1](./0001-schema-files.md): Schema files                                       | What do I write to describe my data?                                                 |
| [RFC 2](./0002-database-tables.md): Database tables                                 | Where is it stored?                                                                  |
| [RFC 3](./0003-actions.md): Actions                                                 | How does a change run?                                                               |
| [RFC 4](./0004-access-rules.md): Access rules                                       | Who may do what?                                                                     |
| [RFC 5](./0005-plugins.md): Plugins                                                 | How is it extended?                                                                  |
| [RFC 6](./0006-rest-mcp-and-errors.md): REST, MCP and errors                        | How do others talk to it?                                                            |
| [RFC 7](./0007-history-events-jobs.md): History, events, jobs                       | What happens after the save?                                                         |
| [RFC 8](./0008-capabilities-and-the-resolver.md): Capabilities and the resolver     | Which plugin provides a service, and how do others call it?                          |
| [RFC 9](./0009-loading-an-app.md): Loading an app                                   | How does an app get from its configuration to running plugins?                       |
| [RFC 10](./0010-settings-and-secrets.md): Settings and secrets                      | What can a plugin be told from outside, and how does a password stay secret?         |
| [RFC 11](./0011-starting-and-stopping.md): Starting and stopping                    | In which order do plugins start and stop, and how long may it take?                  |
| [RFC 12](./0012-contract-runs.md): Contract runs                                    | How do you know that a provider does what its capability promises?                   |
| [RFC 13](./0013-schema-files-and-the-model.md): Schema files and the model          | How do many schema files become one checked model?                                   |
| [RFC 14](./0014-action-definitions-and-the-catalog.md): Action definitions          | What does an action accept and promise, and who checks that?                         |
| [RFC 15](./0015-the-lock-file.md): The lock file                                    | How does an app run only as it was agreed to?                                        |
| [RFC 16](./0016-connections-and-transactions.md): Connections and transactions      | How does code reach the database, and what happens when something fails?             |
| [RFC 17](./0017-from-the-model-to-tables.md): From the model to tables              | Which tables, indexes and foreign keys does a model get?                             |
| [RFC 18](./0018-planning-a-migration.md): Planning a migration                      | What will change in the database, and who agreed to each loss?                       |
| [RFC 19](./0019-running-a-migration.md): Running a migration                        | How do the tables change while people work?                                          |
| [RFC 20](./0020-an-app-from-its-files.md): An app from its files                    | How do schema, actions, plugins and the database become one running app?             |
| [RFC 21](./0021-conditions.md): Conditions                                          | How does one say which records fit, and get the same answer everywhere?              |
| [RFC 22](./0022-access-rules.md): Access rules                                      | Who may see and change what, and how does one rule answer it everywhere?             |
| [RFC 23](./0023-running-an-action.md): Running an action                            | What happens from a request to its answer, and who may join in?                      |
| [RFC 24](./0024-saving-records.md): Saving records                                  | How is a record changed, and what is kept of it?                                     |
| [RFC 25](./0025-deleting-restoring-and-history.md): Deleting, restoring and history | How is a record deleted and brought back, and who can see what happened?             |
| [RFC 34](./0034-exact-amounts-in-code.md): Exact amounts in code                    | How does code calculate with prices, and who sees how it rounded?                    |
> > > > > > > 3fea2a7 (docs(rfcs): add RFC 34 on exact amounts in code)

## The example app

| Collection  | Holds                      | Belongs to |
| ----------- | -------------------------- | ---------- |
| ticket      | The problem and its status | The app    |
| message     | Replies and internal notes | The app    |
| customer    | Who asked                  | The app    |
| team        | Groups of agents           | The app    |
| csat.survey | The customer's rating      | The plugin |

You write four schema files, one role file, one action and one configuration file. This is the configuration, `app.config.json`. It is plain data: the framework reads it and never runs it (FND-21). `eventPrefix` and `settings` come later: until a spec describes them, they are refused.

```json
{
  "app": "helpdesk",
  "eventPrefix": "com.example",
  "plugins": ["@scope/auth-better", "@scope/edge-rest", "@scope/edge-mcp", "@scope/notify", "@example/csat"],
  "providers": { "core.auth": "@scope/auth-better" },
  "settings": { "csat": { "delayHours": 2 } }
}
```

`@scope` and `fw` stand in for the final package and command names. There is no package `sdk` yet: what the examples import from `@scope/sdk`, such as `defineAction`, is in `@unpublished/contracts` today. What already works, step by step: [A first app with plugins](../guides/first-app.md) and [Describe your data](../guides/describe-your-data.md).

## What was tested

| Checked                                                    | How                                                               |
| ---------------------------------------------------------- | ----------------------------------------------------------------- |
| The JSON files are valid and no ID is used twice           | Script                                                            |
| The TypeScript files have valid syntax                     | Parsed only. The framework does not exist yet, so nothing was run |
| The `ticket`, `csat__survey` and history tables            | Created in PostgreSQL 16.16 and MariaDB 10.11.14                  |
| The transaction that closes a ticket                       | Run in both, with the expected rows                               |
| The same request sent twice is stopped by its key          | Run in both                                                       |
| A person from another team finds no ticket and no messages | Run in PostgreSQL                                                 |
| A managed field moves `version` but not `edit_version`     | Run in PostgreSQL. Such fields are gone since (DAT-46)            |

MariaDB 10.11 is older than our minimum of 11.8. Nothing here tests speed, many users at once or a cluster.

## What this work settled

Writing real examples showed 18 places where the plan was silent or disagreed with itself. All 18 answers were accepted on December 22, 2026, and the other pages were updated to match. If a page still differs from an RFC, follow the RFC.

| #   | Problem                                                                      | Decision                                | ID             | RFC |
| --- | ---------------------------------------------------------------------------- | --------------------------------------- | -------------- | --- |
| 1   | No field type for ticket numbers                                             | Add `number`                            | DAT-44         | 1   |
| 2   | No way to write states in a schema file                                      | Add `state`                             | BEH-18         | 1   |
| 3   | A transition's extra input was undefined                                     | Its `require` fields become input       | BEH-18         | 1   |
| 4   | No naming rule for tables                                                    | `sys_`, `csat__survey`, `csat_skip`     | DAT-45         | 2   |
| 5   | Common names can be reserved words in SQL                                    | Quote every name                        | DAT-45         | 2   |
| 6   | Does an action's permission cover its own writes?                            | Yes, if declared in `writes`            | BEH-19         | 3   |
| 7   | A plugin's field cannot be written on a closed ticket, and breaks open forms | It stays in the plugin's own collection | DAT-46         | 3   |
| 8   | A role can allow an action but not one it calls                              | Warn at build time                      | BEH-19         | 3   |
| 9   | No error for a hook that refuses                                             | 409 `action.refused`                    | CON-16         | 3   |
| 10  | No folder for roles                                                          | `access/` in the project                | DEV-13         | 4   |
| 11  | A related collection is easily left open to everyone                         | Warn at build time                      | AUT-17         | 4   |
| 12  | Whose rights does a plugin hook use?                                         | Its own system role, shown at install   | FND-20         | 4   |
| 13  | "After hook" and "subscription" were the same                                | Only the subscription remains           | FND-12         | 5   |
| 14  | No addresses for plugin collections                                          | Under the plugin's key                  | CON-17         | 6   |
| 15  | Page size was 200 on some pages and 100 on others                            | 200 for REST, 100 for MCP               | SHR-02         | 6   |
| 16  | Two styles of error code                                                     | `area.reason` everywhere                | CON-16         | 6   |
| 17  | A ticket with messages could never be deleted                                | The parent takes them to the trash      | DAT-47         | 7   |
| 18  | A subscription could not wait, and the event prefix had no source            | Add `delay` and `eventPrefix`           | BEH-20, CON-08 | 7   |

Managed fields were the first answer to number 7. Their test failed, so the score stays in `csat.survey` (DAT-46, ADR 3).
