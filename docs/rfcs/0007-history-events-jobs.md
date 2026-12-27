# RFC 7: History, events and background work

**Status:** Accepted on December 22, 2026. **Builds on:** DAT-13, DAT-24, BEH-02, BEH-03, BEH-12, CON-08, CON-09. **Needs:** [RFC 2](./0002-database-tables.md) and [3](./0003-actions.md).

One save writes the change, its history and its follow-up work together. If the server dies a moment later, nothing is lost and nothing is half done.

_What happens after a ticket is closed: the event is saved with the change, then sent on from one ordered feed_

```mermaid
flowchart LR
  S["One save<br/>the ticket, the survey, history, the outbox row"] -->|after commit| R["Relay"]
  R --> F["Feed<br/>position 48211"]
  F --> J["Job: csat.send-survey<br/>waits 2 hours, then sends email"]
  F --> W["Webhooks"]
```

## What one save writes

Closing a ticket with `csat` installed writes this, in one transaction:

| Table                | Rows      | Content                                |
| -------------------- | --------- | -------------------------------------- |
| ticket               | 1 changed | Status, resolution, new version        |
| csat\_\_survey       | 1 new     | Created by the plugin's hook           |
| sys\_commit          | 1 new     | Ana ran `ticket.close`                 |
| sys\_change          | 2 new     | One for the ticket, one for the survey |
| sys\_change\_payload | 2 new     | Old and new values                     |
| sys\_outbox          | 1 new     | ticket.closed                          |
| sys\_idempotency     | 1 new     | The result, for a safe repeat          |

## From save to email

1. The **relay** reads the outbox after the commit. It gives the event its place in the workspace's feed.
2. It creates one job for each subscriber. Here that is `csat.send-survey`, due in 2 hours.
3. A **worker** claims the job and holds it for 60 seconds at a time.
4. The job checks that the ticket is still closed, then asks `comm.notify` to send the email.
5. The job is marked as done, and the outbox row is removed 7 days later.

The feed position is given after the commit on purpose. A number taken earlier could be skipped by a reader if a slow save finished late.

## The event

```
{
  "specversion": "1.0",
  "id": "0197f0c2-0000-7000-8000-000000000008",
  "source": "https://support.example.com/w/acme",
  "type": "com.example.ticket.closed",
  "subject": "ticket/0197f0c2-0000-7000-8000-000000000005",
  "time": "2026-12-22T23:36:19.464Z",
  "feed": "f1",
  "position": "48211",
  "data": { "id": "0197f0c2-0000-7000-8000-000000000005", "version": 8, "changed": ["status", "resolution"] }
}
```

It carries names of changed fields, not values. The receiver reads the ticket again, and access rules apply to that read. The `com.example` prefix comes from `eventPrefix` in the app's configuration.

Webhooks read this feed. Subscriptions run with the change ([RFC 62](./0062-work-that-happens-later.md)), and live updates look at the history ([RFC 68](./0068-live-updates.md)). All of them come from the same commit record, so they cannot disagree about what happened.

## Running twice

A job may run twice. A worker can send the email and die before it says so. Nothing can fully prevent this across two systems, so the job's ID goes with the message, and the mail service or `comm.notify` drops a repeat.

| Work                             | How a repeat is made safe                                  |
| -------------------------------- | ---------------------------------------------------------- |
| Change records                   | Run an action with the job's ID as its key                 |
| Call a service that accepts keys | Send the job's ID                                          |
| Call a service that does not     | Save "about to send" first, and ask a person after a crash |

## Rules

- A failed job is tried 10 times, with longer waits, over at most about 43 minutes.
- After that it is listed as failed, and a person can run it again.
- A job checks access when it runs, not only when it was created.
- One busy workspace cannot hold up the others. Each has its own lanes.

## Two rules this RFC adds

**Deleting a ticket that has messages.** Messages are append-only, so nobody can delete one alone. Deleting the ticket takes them to the trash with it, and restoring it brings them back (DAT-47). This works only if their relation says `"onDelete": "cascade"`. Erasing personal data stays a separate step.

**Delay in a subscription.** The example waits 2 hours. A subscription may declare such a delay (BEH-20), so a plugin needs no timer of its own.

## Rejected

- **Sending email inside the save.** A slow mail server would hold the ticket locked, and a rollback could not unsend it.
- **A separate message broker as a requirement.** It would be one more thing to run, and it cannot share the database transaction.

## Open

- Should an event say which plugin caused it? It would help debugging, but shows internals to webhook receivers.
