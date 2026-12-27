# The plan

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it.

Most pages are written in the present tense, as if the framework were finished. It is not: the [README](../README.md) says what exists.

- **Using it:** it is meant to be free and open. There is no license yet, so you may read the code but not use it.
- **Reporting a security problem:** the way to do this comes later.

Many pages name codes. `FND-21` is a decision, in the [register of decisions](./decisions/register.md). `Q-FND-2` is a question that a test has to answer, in [Tests to run](./risks/tests-to-run.md). `S-020` is a [spec](./specs/README.md).

## Where to start

| Page                                                               | Answers                                                                                             |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| [Your first own route](./guides/your-first-route.md)               | How do I answer at an address with my own code?                                                     |
| [A first app with plugins](./guides/first-app.md)                  | What works today, and how do I try it?                                                              |
| [Describe your data](./guides/describe-your-data.md)               | How do I describe my data today, and check it?                                                      |
| [Say who may do what](./guides/who-may-do-what.md)                 | How do I write roles and limits today, and see what they allow?                                     |
| [Write and run an action](./guides/write-an-action.md)             | How do I write the code of an action today, and run it?                                             |
| [Call your app over REST](./guides/call-your-app-over-rest.md)     | How does another program use my app over HTTP?                                                      |
| [Write a plugin and say what it may do](./guides/plugin-rights.md) | How does a plugin get rights in my app, and what does an update change?                             |
| [One app for many companies](./guides/many-companies.md)           | How do I switch an app to many companies, and make one?                                             |
| [What happens when a server dies](./guides/servers-that-die.md)    | What does my app keep when a server is killed, and how can I see it?                                |
| [Give something out once](./guides/give-something-out-once.md)     | How does a tent, a seat or a chair never go to two people?                                          |
| [Finish a migration](./guides/finish-a-migration.md)               | How do I end a migration, so that no older release is needed any more?                              |
| [Purpose and principles](./principles.md)                          | What is it for, and what decides when goals conflict?                                               |
| [The way to version 1](./roadmap.md)                               | What is built in which order?                                                                       |
| [RFCs](./rfcs/README.md)                                           | What would you write, and what happens then? One small app as the example                           |
| [Specs](./specs/README.md)                                         | What has to hold for each part, so that a test can check it? And which parts still wait for a test? |
| [Decisions](./decisions/README.md)                                 | What was decided, and what is still open?                                                           |
| [Risks](./risks/README.md)                                         | What can go wrong, and which tests are still to run?                                                |
| [Shared rules](./shared-rules/README.md)                           | Which guarantees, limits and budgets hold everywhere?                                               |
| [Use cases](./use-cases/README.md)                                 | Which applications is it measured against?                                                          |

The pages below `branches/` go into detail, one folder for each area.
