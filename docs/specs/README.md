# Specs

> **This is a plan.** Nothing in it is built unless the code in this repository shows it.

A spec says what has to hold for one part of the framework: stories of the people who use it, each with criteria that a test can check. How it is built stands in the [RFCs](../rfcs/README.md).

**Every spec here is accepted.** That means agreed, not built: the [README](../../README.md) says what exists. Where a spec or a part of it still waits for a test, the last column says so, and the spec itself names the exact criteria. Nobody builds these parts before. The tests, and what counts as passed, stand in [Tests to run](../risks/tests-to-run.md).

The specs are listed by the [stage](../roadmap.md) in which most of each is built. The numbers only show the order in which they were begun.

The parts of a spec that come in another stage stand [at the end](#parts-that-come-in-a-later-stage).

## Foundation: schema, actions and capabilities

| Spec                                                 | What it settles                                             | Still open |
| ---------------------------------------------------- | ----------------------------------------------------------- | ---------- |
| [S-001](./S-001-one-provider-for-each-capability.md) | Which plugin provides a service, and what if none or two do |            |
| [S-010](./S-010-providers-keep-their-promise.md)     | How a provider is checked against what it promises          |            |
| [S-011](./S-011-load-an-app.md)                      | How an app is loaded, completely or not at all              |            |
| [S-012](./S-012-settings-and-secrets.md)             | Settings of plugins, and how a secret stays one             |            |
| [S-013](./S-013-lock-what-was-resolved.md)           | How an app runs only as it was agreed to                    |            |
| [S-014](./S-014-start-and-stop-plugins.md)           | In which order plugins start and stop                       |            |
| [S-020](./S-020-read-the-schema-files.md)            | Reading and checking the schema files                       |            |
| [S-021](./S-021-one-model-from-all-schema-files.md)  | One model from the files of the app and its plugins         |            |
| [S-022](./S-022-define-actions.md)                   | Which actions there are, and what each accepts and may do   |            |

## Data: databases, access and tenancy

| Spec                                                      | What it settles                                                   | Still open                                                                                |
| --------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [S-015](./S-015-give-out-once.md)                         | Giving out a scarce thing once, such as a tent for a weekend      | 1,000 people at once, and a server that is killed: Q-UCS-2                                |
| [S-016](./S-016-entries-that-stay.md)                     | Entries that nobody changes, and totals that can be counted again | How soon a total is right: Q-UCS-6                                                        |
| [S-017](./S-017-exact-amounts.md)                         | Exact amounts, equal on both databases                            |                                                                                           |
| [S-023](./S-023-plan-a-migration.md)                      | What will change in the database, and who agreed to a loss        |                                                                                           |
| [S-024](./S-024-keep-workspaces-apart.md)                 | Never reaching the data of another workspace                      |                                                                                           |
| [S-025](./S-025-one-rule-for-every-way-to-a-record.md)    | One rule for every way to a record                                |                                                                                           |
| [S-027](./S-027-run-a-migration.md)                       | Changing the tables while people work                             | A new index on a table with records, on a Galera cluster: Q-OPS-5                         |
| [S-028](./S-028-place-workspaces.md)                      | Shared and isolated workspaces, and running the platform          |                                                                                           |
| [S-042](./S-042-hand-out-and-explain-access.md)           | Handing out rights, agents that act for a person, and asking why  | Several servers of a Galera cluster: Q-AUT-7. How many rules one person can have: Q-AUT-2 |
| [S-046](./S-046-settings-of-a-workspace.md)               | What a workspace may set for itself                               |                                                                                           |
| [S-047](./S-047-see-what-the-framework-costs-in-speed.md) | What access rules, history and workspaces cost in speed           | A second language: Q-DAT-3                                                                |
| [S-049](./S-049-save-a-record-and-know-its-history.md)    | Saving, deleting, restoring, and the history of a record          |                                                                                           |
| [S-050](./S-050-find-records.md)                          | Filtering, sorting, going through pages, counting and totals      | How fast a first page is: Q-DAT-10                                                        |
| [S-051](./S-051-run-an-action.md)                         | An action happens as a whole, once, or not at all                 |                                                                                           |
| [S-052](./S-052-when-a-database-server-fails.md)          | What people see when a database server fails                      | Both times of 10 seconds: Q-SHR-6                                                         |
| [S-053](./S-053-the-same-results-everywhere.md)           | Testing that an app does the same on both databases               |                                                                                           |
| [S-054](./S-054-point-to-several-records.md)              | A field that points to several records                            |                                                                                           |
| [S-066](./S-066-compare-speed-with-payload.md)            | Comparing the speed with Payload                                  |                                                                                           |
| [S-069](./S-069-a-report-in-sql.md)                       | A report that the app developer writes in SQL                     |                                                                                           |
| [S-073](./S-073-use-a-field-that-a-plugin-adds.md)        | Using a field that a plugin adds, and disabling the plugin        | How long writes wait on a Galera cluster: ADR 4                                           |

## APIs and sign-in: surfaces and services

| Spec                                                          | What it settles                                                            | Still open                                                                            |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [S-031](./S-031-let-an-assistant-help.md)                     | What an AI assistant may do for a member                                   | Connecting it: Q-IDN-5. A few general tools: Q-AIN-3. Every change by an agent: S-036 |
| [S-032](./S-032-one-command-line.md)                          | One command line for people and programs                                   | How long a first start takes: Q-DEV-5                                                 |
| [S-033](./S-033-let-the-right-people-sign-in.md)              | Signing up and signing in, without telling who has an account              | Accounts of a company: Q-IDN-2                                                        |
| [S-034](./S-034-end-a-sign-in-at-once.md)                     | Closing a sign-in at once, and how long one lasts                          | Accounts of a company: Q-IDN-2. A yes to an agent: S-036                              |
| [S-040](./S-040-stop-or-delete-a-workspace.md)                | Stopping a workspace, opening it again, and deleting it                    |                                                                                       |
| [S-043](./S-043-let-another-program-work-with-the-app.md)     | REST for other programs                                                    |                                                                                       |
| [S-048](./S-048-secrets-and-addresses-of-a-workspace.md)      | Secrets and outside addresses of a workspace                               |                                                                                       |
| [S-055](./S-055-replace-a-server-while-people-work.md)        | Replacing a server while people work                                       |                                                                                       |
| [S-056](./S-056-too-much-at-once.md)                          | Limits for callers and workspaces                                          | How well others are protected, in numbers: Q-SHR-1                                    |
| [S-057](./S-057-see-how-a-running-app-is-doing.md)            | What a running app shows, and when it refuses to start                     |                                                                                       |
| [S-058](./S-058-keep-files-with-a-record.md)                  | Files that belong to a record                                              |                                                                                       |
| [S-059](./S-059-get-the-first-person-in-and-invite-others.md) | The first person in an app, and inviting others                            | Rests on signing in: S-033                                                            |
| [S-060](./S-060-tell-another-program.md)                      | Telling another program that something happened                            | How soon an event can be read: Q-CON-7                                                |
| [S-061](./S-061-the-life-of-a-token.md)                       | How long a token lives, and how it is replaced                             |                                                                                       |
| [S-067](./S-067-an-address-of-its-own.md)                     | An address of the app for what another program sends                       | Rests on proving who one is once more: S-034                                          |
| [S-068](./S-068-one-record-under-several-names.md)            | Pointing to any record, merging two, and IDs from elsewhere                |                                                                                       |
| [S-070](./S-070-keep-data-with-a-form-of-its-own.md)          | Data with a form of its own, such as the answer of a payment service       |                                                                                       |
| [S-071](./S-071-ask-another-server.md)                        | Calls from the code of an app to another server                            | Calls from a job rest on jobs: S-035                                                  |
| [S-072](./S-072-help-from-the-server.md)                      | How the person who runs the app helps when nobody can sign in              |                                                                                       |
| [S-074](./S-074-come-back-from-a-backup.md)                   | Proving a backup, and coming back from it without doing harm               |                                                                                       |
| [S-076](./S-076-a-new-version-of-the-framework.md)            | Taking a new version of the framework with all data                        | A new index of its own on a table with records, on a Galera cluster: Q-OPS-5          |
| [S-078](./S-078-the-key-to-all-secrets.md)                    | Changing, checking and losing the key to all secrets                       |                                                                                       |
| [S-080](./S-080-who-was-in-our-data.md)                       | Who came in, was refused, or took data out                                 | What is noted about a company's service: Q-IDN-2                                      |
| [S-084](./S-084-work-at-fixed-times.md)                       | Work that begins at fixed times, once each time                            | Rests on jobs: S-035                                                                  |
| [S-086](./S-086-try-something-with-real-data.md)              | Trying something with the real data, without anybody outside hearing of it |                                                                                       |
| [S-088](./S-088-change-the-records-in-a-migration.md)         | Giving old records another shape, such as another type of a field          |                                                                                       |
| [S-089](./S-089-let-in-whoever-signs-up.md)                   | People who sign up get in by themselves, with one role for all             | Removing a member is not designed yet                                                 |
| [S-090](./S-090-see-each-change-at-once.md)                   | The app follows each file that a developer saves                           | How fast: not measured yet                                                            |
| [S-091](./S-091-look-without-signing-in.md)                   | Visitors see chosen collections and fields without signing in              | Closed in production until requests of visitors are limited (S-056)                   |
| [S-092](./S-092-try-the-api-in-the-browser.md)                | A page to read and try the API while an app is built                       |                                                                                       |
| [S-093](./S-093-open-a-workspace-of-my-own.md)                | Customers open their own workspace, within limits                          | Closed until the operator allows it, and in production until sign-ups are limited     |
| [S-094](./S-094-begin-with-sample-records.md)                 | Invented records and people for whoever builds an app                      |                                                                                       |
| [S-095](./S-095-sign-in-with-google-or-github.md)             | Signing in with an account at Google or GitHub                             | Opens together with the other ways to sign in (S-033)                                 |
| [S-096](./S-096-a-client-that-knows-my-app.md)                | A page of one's own that knows every field of the app                      | How large: not measured yet                                                           |
| [S-099](./S-099-begin-with-an-app-that-works.md)              | A new app begins empty or as a help desk                                   | Waits for sample data. The help desk becomes S-108                                    |
| [S-102](./S-102-look-at-the-data.md)                          | A screen to look at records while an app is built                          | S-102.4 and S-102.5 come after the rest                                               |
| [S-103](./S-103-see-what-the-app-is-doing.md)                 | What the window says at the start and for each request                     |                                                                                       |
| [S-104](./S-104-get-on-from-any-answer.md)                    | Commands for an app that exists, and what comes next                       |                                                                                       |
| [S-105](./S-105-look-it-up-and-trust-it.md)                   | Pages to look things up in, and how they stay true                         | The description of an app, in S-105.4: RFC 37 is not built whole                      |
| [S-106](./S-106-a-command-of-my-own.md)                       | Commands that an app or a plugin adds                                      | On a production target: waits for a way to sign in at the terminal                    |
| [S-107](./S-107-take-records-to-another-app.md)               | Carrying records between apps, from tables, undoing it, and test data      | On a production target: waits for a way to sign in at the terminal                    |
| [S-108](./S-108-send-invoices-for-many-companies.md)          | The example product, which grows with the framework                        |                                                                                       |
| [S-109](./S-109-write-my-own-routes-and-services.md)          | Routes, services and rules in the code of an app                           |                                                                                       |

## Drafts: drafts and languages in the core

| Spec                                                   | What it settles                                        | Still open                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| [S-026](./S-026-publish-many-changes-at-once.md)       | Publishing many changes at once                        | Change sets, S-026.2 to .4: Q-DAT-3 failed, and another way is still to be measured; Q-DAT-4 |
| [S-044](./S-044-read-a-language-that-was-agreed-on.md) | Several languages, and which one stands in for another | Lists, S-044.2: Q-DAT-3, as for S-026                                                        |
| [S-062](./S-062-look-at-it-then-let-it-out.md)         | Who may look at a draft, agree to it and publish it    | All of it: a design of its own. Sets also: Q-DAT-4                                           |
| [S-063](./S-063-change-many-records-in-one-go.md)      | Changing many records in one go                        |                                                                                              |
| [S-064](./S-064-put-a-page-together.md)                | A page made of parts                                   |                                                                                              |
| [S-065](./S-065-a-fork-takes-over-from-a-plugin.md)    | A changed copy of a plugin takes over its data         |                                                                                              |
| [S-101](./S-101-start-a-plugin-with-one-command.md)    | A new plugin with a small app to try it in             |                                                                                              |

## Not here yet

Other specs name these. Each rests as a whole on a test without a good result, so it is not published yet.

| Spec  | About                                       | Waits for                    |
| ----- | ------------------------------------------- | ---------------------------- |
| S-045 | Signing in with the accounts of a company   | Q-IDN-2                      |
| S-035 | Work that is done later, and not lost       | Q-BEH-3, Q-BEH-4 and Q-SHR-4 |
| S-036 | A person's yes to what an agent wants to do | Q-AIN-8                      |

## Parts that come in a later stage

A stage is done without these parts of its specs. Some other specs name the stage beside a story, such as [S-046](./S-046-settings-of-a-workspace.md).

| Story                                                | Part                                                                                                                | Comes in         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------- |
| S-014.2                                              | Waiting for the database at the start, a database that is too new, and one isolated workspace that cannot be served | Data             |
| S-024.1, S-042.2, S-042.4, S-051.1, S-051.2, S-052.3 | What holds for jobs, for the events that start them, and for mail                                                   | APIs and sign-in |
| S-025.2, S-042.4                                     | Exports and changes of many records, which run as jobs                                                              | APIs and sign-in |
| S-027.1                                              | The change of a filled record in the feed of the workspace                                                          | APIs and sign-in |
| S-051.2                                              | Pressing "Send" twice in a page or a client of the framework                                                        | APIs and sign-in |
| S-052.3                                              | The address at which a tool asks whether the app should be started again                                            | APIs and sign-in |
