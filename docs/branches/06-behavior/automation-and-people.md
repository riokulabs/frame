# Automation, workflows and people

Rules, workflows, approvals and notifications are plugins on the same jobs, timers and actions. The core records causes, limits work and holds actions. Numbers are starting defaults.

## Rules

| Part      | Contract                                                                    |
| --------- | --------------------------------------------------------------------------- |
| Event     | A declared event from the workspace feed, or a timer                        |
| Condition | The shared language (DAT-11), with old value, new value and actor           |
| Action    | Any registered action with its major version. A rule has no other power     |
| Order     | A list set by people. Rules for one record run in feed order                |
| Run       | Saved with rule version, event, condition result, actions, cost and outcome |

There are two moments. **Inline rules** are record transforms (DAT-19). They only set fields on the record being saved, once, in declared order, before validation. They get no network client, may not query, and share a budget of 50 ms. **After rules** run as jobs. Most rules are of the second kind.

Between the event and the run, the record may have changed. An after rule tests change conditions against the event and all others against the current record. This is the default, and the run shows both.

**Who it runs as.** Each rule has a service account of the workspace, not its author. Rules may share one. A person can save a rule only if they hold every permission it uses. The rule keeps working when the author leaves (AUT-03, AUT-09).

**Loops.** Every reaction carries a root cause and depth.

- The chain stops after 5 hops. [Jira](https://support.atlassian.com/cloud-automation/docs/automation-service-limits/) stops at 10.
- A rule does not react to its own change unless it says so. Imports skip rules by default.
- A rule may change one record at most 10 times in an hour. This catches loops through outside systems, where the depth is lost.
- One cause may run 100 actions.

A stopped run is marked `loop` or `over budget`, and names the chain. A rule that fails 20 times in a row is switched off and its owner is told.

A test mode dry-runs a rule against past events.

## Durable workflows

Some work takes days: send a contract, wait for a signature, remind, then cancel. We build this as a plugin with a declared graph of steps (BEH-15).

| Option                                                          | Fit                                                                                                                                                                         |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replay code, as [DBOS](https://docs.dbos.dev/architecture) does | It is built on PostgreSQL, so it does not fit an installation that runs only MariaDB. Workflow code must be deterministic, and code changes need patches or pinned versions |
| A separate workflow server                                      | Needs another service beside the database, which OPS-02 rules out as a default                                                                                              |
| Declared steps on our jobs and timers                           | Runs on both engines. Less freedom than code                                                                                                                                |

A step is an action, a job, a wait for time or event, an approval, a branch, a parallel group or a child workflow. The plugin saves each step's result before the next one starts. After a crash it continues from the saved step.

- A run keeps the workflow version it started with. A new version applies to new runs. Moving a run needs a step map.
- An event may arrive before its wait begins. Events are therefore saved by run and key, and a wait looks there first.
- Each step may name a compensation. They run in reverse order.
- A definition may have 200 steps, and a run 256 KB of state.

Teams that already run Temporal can offer it behind the same `workflow.runs` interface: start, signal, cancel and read status.

## Approvals and human tasks

A task is a record that waits for a person. It has a subject, candidates, a due time and a form taken from an action's input schema.

- **Claiming** is a guarded update, so two people cannot take one task.
- **Decision rules** are any one, all, or a number of the candidates. One rejection ends it by default.
- **A second person** is required when the action demands one (AUT-13). Otherwise a person may approve their own agent’s request. Decisions are made only in our signed-in interface.
- **Delegation** adds the delegate for a set period. Both names are recorded.
- **Timeout** can remind, escalate or reject. It never approves.
- **Validity.** An approval is tied to the record version. A change to a listed field cancels it.
- If no candidate is left, the task goes to the workspace owner.

Access is checked again at the decision.

## Notifications

A plugin says what happened and to whom. It does not choose a channel.

1. **Intent:** type, recipients, subject record and a deduplication key.
2. **Audience:** remove the person who caused it and anyone who cannot read the record now.
3. **Preference:** apply the workspace default, then the person's choice per type and channel. Some types, such as security alerts, cannot be turned off.
4. **Timing:** send now, or add to a digest. Quiet hours use the person's time zone.
5. **Delivery:** one job per person and channel.

| Topic          | Rule                                                                                   |
| -------------- | -------------------------------------------------------------------------------------- |
| Inbox          | Always available, and the only channel in the base plugin                              |
| Other channels | Capability `notify.channel`: send, check and report status                             |
| Duplicates     | Same person, type and key within 10 minutes become one                                 |
| Escalation     | Email can wait 5 minutes and is skipped if the item was read                           |
| Digest         | A timer per person. Access is checked again when it is built                           |
| Text           | Templates per type, channel and locale, with declared variables. Values are escaped    |
| Status         | Queued, accepted, delivered, bounced or failed. "Accepted" is never shown as delivered |
| Volume         | 1,000 recipients per intent. More needs a bulk operation                               |

A hard bounce disables that address until it is confirmed again.

## Comments and threads

This small plugin attaches a thread to any record, field, block or text range.

- A thread has a visibility, such as internal or public. A reply cannot be wider than its thread.
- Readers need access to the record and the visibility. Mentioning someone does not grant access.
- An edit keeps the old text, and a delete leaves a marker.
- A text anchor saves the block ID, the quoted text and the record version. If the text is gone, the comment stays and is marked `outdated`.
- Comments do not change the record's version, so they never cause an edit conflict.

Support messages can use the same threads with an email connector (CON-15).

## Depends on

- BEH-05: causes and budgets.
- CON-09, DAT-19: feed order and transforms.
- BEH-12, BEH-13: safe repeats and timers.
- AUT-09, AUT-13, IDN-11: rule accounts and approvals.
- DAT-11: rule conditions.

## Affects

- FND: capabilities `workflow.runs`, `notify.channel` and `core.holds`.
- EXP: rule builder, run history, task inbox and preferences.
- AIN: agents can propose rules, and dry runs explain them.
- SHR: loop, notification and workflow limits join the catalog.
- TRU: run history and notification text need retention rules.
