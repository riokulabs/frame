# RFCs

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it.

These RFCs describe the framework by building one small app with it: a ticketing system with a survey plugin. The other pages say what was decided and why. These say what you would write, what is stored and what happens.

Each page says what holds now. When a rule changed, and why, is in the pull request that changed it (`git log -p` on the file).

## Read in this order

| Page                                                                                                                      | Answers                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Worked example                                                                                                            | What happens, start to finish, when a ticket is closed?                                    |
| Glossary                                                                                                                  | What does each word mean?                                                                  |
| [RFC 1](./0001-schema-files.md): Schema files                                                                             | What do I write to describe my data?                                                       |
| [RFC 2](./0002-database-tables.md): Database tables                                                                       | Where is it stored?                                                                        |
| [RFC 3](./0003-actions.md): Actions                                                                                       | How does a change run?                                                                     |
| [RFC 4](./0004-access-rules.md): Access rules                                                                             | Who may do what?                                                                           |
| [RFC 5](./0005-plugins.md): Plugins                                                                                       | How is it extended?                                                                        |
| [RFC 6](./0006-rest-mcp-and-errors.md): REST, MCP and errors                                                              | How do others talk to it?                                                                  |
| [RFC 7](./0007-history-events-jobs.md): History, events, jobs                                                             | What happens after the save?                                                               |
| [RFC 8](./0008-capabilities-and-the-resolver.md): Capabilities and the resolver                                           | Which plugin provides a service, and how do others call it?                                |
| [RFC 9](./0009-loading-an-app.md): Loading an app                                                                         | How does an app get from its configuration to running plugins?                             |
| [RFC 10](./0010-settings-and-secrets.md): Settings and secrets                                                            | What can a plugin be told from outside, and how does a password stay secret?               |
| [RFC 11](./0011-starting-and-stopping.md): Starting and stopping                                                          | In which order do plugins start and stop, and how long may it take?                        |
| [RFC 12](./0012-contract-runs.md): Contract runs                                                                          | How do you know that a provider does what its capability promises?                         |
| [RFC 13](./0013-schema-files-and-the-model.md): Schema files and the model                                                | How do many schema files become one checked model?                                         |
| [RFC 14](./0014-action-definitions-and-the-catalog.md): Action definitions                                                | What does an action accept and promise, and who checks that?                               |
| [RFC 15](./0015-the-lock-file.md): The lock file                                                                          | How does an app run only as it was agreed to?                                              |
| [RFC 16](./0016-connections-and-transactions.md): Connections and transactions                                            | How does code reach the database, and what happens when something fails?                   |
| [RFC 17](./0017-from-the-model-to-tables.md): From the model to tables                                                    | Which tables, indexes and foreign keys does a model get?                                   |
| [RFC 18](./0018-planning-a-migration.md): Planning a migration                                                            | What will change in the database, and who agreed to each loss?                             |
| [RFC 19](./0019-running-a-migration.md): Running a migration                                                              | How do the tables change while people work?                                                |
| [RFC 20](./0020-an-app-from-its-files.md): An app from its files                                                          | How do schema, actions, plugins and the database become one running app?                   |
| [RFC 21](./0021-conditions.md): Conditions                                                                                | How does one say which records fit, and get the same answer everywhere?                    |
| [RFC 22](./0022-access-rules.md): Access rules                                                                            | Who may see and change what, and how does one rule answer it everywhere?                   |
| [RFC 23](./0023-running-an-action.md): Running an action                                                                  | What happens from a request to its answer, and who may join in?                            |
| [RFC 24](./0024-saving-records.md): Saving records                                                                        | How is a record changed, and what is kept of it?                                           |
| [RFC 25](./0025-deleting-restoring-and-history.md): Deleting, restoring and history                                       | How is a record deleted and brought back, and who can see what happened?                   |
| [RFC 26](./0026-the-command-line.md): The command line                                                                    | Which commands are there, and how does a program use them?                                 |
| [RFC 27](./0027-finding-records.md): Finding records                                                                      | How does one find records, and learn nothing of the hidden ones?                           |
| [RFC 28](./0028-text-without-case-and-accents.md): Text without case and accents                                          | How does one find "Zoe" and mean "Zoé"?                                                    |
| [RFC 30](./0030-what-a-running-app-shows.md): What a running app shows                                                    | Is all well, and what happened to one person?                                              |
| [RFC 31](./0031-a-safe-start.md): A safe start                                                                            | What keeps an unsafe app from starting, and who allowed which risk?                        |
| [RFC 33](./0033-testing-an-app.md): Testing an app                                                                        | How does one show that both databases give the same answers, and that nothing leaks?       |
| [RFC 34](./0034-exact-amounts-in-code.md): Exact amounts in code                                                          | How does code calculate with prices, and who sees how it rounded?                          |
| [RFC 35](./0035-workspaces.md): Workspaces                                                                                | How does a workspace come to be, and where is its data?                                    |
| [RFC 36](./0036-answering-requests.md): Answering requests                                                                | Who asks, for which workspace, and which plugin answers?                                   |
| [RFC 37](./0037-rest-and-its-description.md): REST and its description                                                    | How does a program use the app over REST, and what may change without breaking it?         |
| [RFC 38](./0038-the-roles-of-a-member.md): The roles of a member                                                          | Who gives a role, to whom, and when does it count?                                         |
| [RFC 39](./0039-tokens.md): Tokens                                                                                        | How does a program sign in for a member, and how does one stop it?                         |
| [RFC 40](./0040-giving-out-once.md): Giving out once                                                                      | How is one tent never booked twice?                                                        |
| [RFC 41](./0041-totals-that-can-be-counted-again.md): Totals that can be counted again                                    | How does a balance stay right when many save at once?                                      |
| [RFC 42](./0042-for-which-version-a-database-is.md): For which version a database is                                      | Which version may use this database?                                                       |
| [RFC 43](./0043-jobs.md): Jobs                                                                                            | How is work for later done, whatever stops in between?                                     |
| [RFC 44](./0044-drafts-and-languages.md): Drafts and languages                                                            | How does a record have languages and drafts? After version 1, and designed again first     |
| [RFC 45](./0045-signing-in-with-a-password.md): Signing in with a password                                                | How does a person get a password and sign in?                                              |
| [RFC 46](./0046-types-from-the-schema.md): Types from the schema                                                          | How does the editor know the collections and fields of an app?                             |
| [RFC 47](./0047-running-in-production.md): Running in production                                                          | What does an app need in production, behind a proxy?                                       |
| [RFC 48](./0048-calls-to-other-servers.md): Calls to other servers                                                        | How does an app call the server of somebody else?                                          |
| [RFC 49](./0049-fields-from-plugins.md): Fields from plugins                                                              | How does a plugin add a field to a collection of somebody else?                            |
| [RFC 50](./0050-members-of-a-workspace.md): The members of a workspace                                                    | What is known of a member, and who reads it?                                               |
| [RFC 51](./0051-mail-for-signing-in.md): Mail for signing in, and a new password                                          | How do the mails for getting in reach people?                                              |
| [RFC 52](./0052-counting-tries.md): Counting tries, and common passwords                                                  | What stops somebody who guesses passwords?                                                 |
| [RFC 54](./0054-what-the-window-shows.md): What the window shows                                                          | What does a developer see of an app that runs?                                             |
| [RFC 55](./0055-develop.md): An app that follows its files                                                                | How does somebody see each change at once?                                                 |
| [RFC 58](./0058-routes.md): Routes, and an app that runs in any server                                                    | How does a developer write an address of their own, and run the app where they want?       |
| [RFC 59](./0059-services-and-the-registry.md): Services, and one registry for everything                                  | How does an app share its own code, and where does something new plug in?                  |
| [RFC 60](./0060-around.md): One rule around many routes                                                                   | How does an app check, limit or measure many routes at once?                               |
| [RFC 61](./0061-count-and-sum.md): Counting and adding up in code                                                         | How does code get one number about many records?                                           |
| [RFC 62](./0062-work-that-happens-later.md): Work that happens later                                                      | How does code react to an event, run in the background, or at fixed times?                 |
| [RFC 63](./0063-tables-that-can-grow.md): Tables that can grow                                                            | What happens to the history, the events and the list of servers when an app gets large?    |
| [RFC 64](./0064-fair-turns.md): Fair turns between companies                                                              | What happens when more is asked than a server can do?                                      |
| [RFC 65](./0065-several-servers.md): Several servers of one app                                                           | What do they know of each other, and can that make them faster?                            |
| [RFC 66](./0066-inviting-people.md): Inviting people, and a fresh proof of who asks                                       | How does an owner let somebody in, and what does it take to give rights?                   |
| [RFC 67](./0067-fields-with-several-links.md): Fields with several links                                                  | Where are the links, and what does an answer show of hidden ones?                          |
| [RFC 68](./0068-live-updates.md): Live updates                                                                            | How does a page hear that a record changed, and who hears nothing?                         |
| [RFC 71](./0071-forms-in-code.md): Reading records in code, and asking for a right                                        | How does code say what it wants to read, and whether the caller may see it?                |
| [RFC 72](./0072-times-numbers-and-traces.md): Where the time went                                                         | Which request was slow and why, and how do numbers and traces get to a tool?               |
| [RFC 73](./0073-several-processes.md): Several processes on one computer                                                  | How does one start use several processors, and what if one hangs?                          |
| [RFC 74](./0074-what-a-read-promises.md): What a read promises                                                            | How old can an answer be, and how does code ask for a new one?                             |
| [RFC 75](./0075-when-our-own-tables-change.md): When our own tables change                                                | How does a database get from one version of the framework to the next?                     |
| [RFC 76](./0076-records-changed-by-code.md): A migration changes records by code                                          | How do old records get the shape that a new release needs?                                 |
| [RFC 78](./0078-plugins-for-collections-that-the-app-names.md): Plugins for collections that the app names                | How does a plugin work for collections that its author has never seen?                     |
| [RFC 79](./0079-what-the-asker-may-do-and-data-for-another-plugin.md): What the asker may do, and data for another plugin | How does a plugin show and save only what a person may see and do?                         |
| [RFC 80](./0080-rows-that-belong-to-a-record.md): Rows that belong to a record                                            | What becomes of a draft or a comment when its record goes?                                 |
| [RFC 81](./0081-who-asks-in-the-same-message.md): Who asks, in the same message as the question                           | How does a list need one message for who asks and what they see, and no right from memory? |
| [RFC 82](./0082-questions-that-are-prepared-once.md): Questions that are prepared once                                    | How does a question build its statement once, and never with a wrong right or company?     |

## The example app

| Collection  | Holds                      | Belongs to |
| ----------- | -------------------------- | ---------- |
| ticket      | The problem and its status | The app    |
| message     | Replies and internal notes | The app    |
| customer    | Who asked                  | The app    |
| team        | Groups of agents           | The app    |
| csat.survey | The customer's rating      | The plugin |

You write four schema files, one role file, one action and one configuration file. This is the configuration, `app.config.json`. It is plain data: the framework reads it and never runs it (FND-21). `eventPrefix` comes later: until then it is refused.

```json
{
  "app": "helpdesk",
  "eventPrefix": "com.example",
  "plugins": ["@scope/auth-better", "@scope/edge-rest", "@scope/edge-mcp", "@scope/notify", "@example/csat"],
  "providers": { "core.auth": "@scope/auth-better" },
  "settings": { "csat": { "delayHours": 2 } }
}
```

`@scope` and `fw` stand in for the names of the packages and the command. The names are decided ([ADR 10](../decisions/adr/0010-one-package-to-install.md)): `@scope/sdk` stands for `@riokulabs/frame`, `@scope/testing` for `@riokulabs/frame/testing`, `@scope/auth-better` for `@riokulabs/frame-auth-better` and `@scope/edge-rest` for `@riokulabs/frame-rest`. Nothing is renamed yet: today, `defineAction` is in `@unpublished/sdk`. What already works, step by step: [A first app with plugins](../guides/first-app.md), [Describe your data](../guides/describe-your-data.md), [Say who may do what](../guides/who-may-do-what.md), [Write and run an action](../guides/write-an-action.md) and [Write a plugin and say what it may do](../guides/plugin-rights.md).

## What was tested

| Checked                                                    | How                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| The JSON files are valid and no ID is used twice           | Script                                                 |
| The TypeScript files have valid syntax                     | Parsed only, before the framework existed              |
| The `ticket`, `csat__survey` and history tables            | Created in PostgreSQL 16.16 and MariaDB 10.11.14       |
| The transaction that closes a ticket                       | Run in both, with the expected rows                    |
| The same request sent twice is stopped by its key          | Run in both                                            |
| A person from another team finds no ticket and no messages | Run in PostgreSQL                                      |
| A managed field moves `version` but not `edit_version`     | Run in PostgreSQL. Such fields are gone since (DAT-46) |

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
