# Worked example: closing a ticket

Ana, a support agent, closes ticket 1042. Two hours later the customer gets a survey, and the next day their score is saved in the survey. This page follows every step and names the RFC behind it.

_Closing a ticket, step by step: ana gets her answer at once, and the survey follows later_

```mermaid
sequenceDiagram
  actor Ana
  participant REST as REST edge
  participant A as Action ticket.close
  participant P as csat plugin
  participant DB as Database
  Ana->>REST: close ticket 1042
  REST->>A: ticket.close
  rect rgba(128,128,128,0.15)
    Note over A,DB: One transaction
    A->>DB: lock, check access
    A->>DB: save the ticket
    A->>P: inside hook
    P->>DB: save the survey
    A->>DB: history, outbox
  end
  A-->>REST: closed, version 8
  REST-->>Ana: closed, version 8
  Note over P,DB: 2 hours later
  P->>P: send the survey email
  Note over P: the customer answers: 4
  P->>DB: save the score
```

## Before we start

|             | Value                                              |
| ----------- | -------------------------------------------------- |
| Workspace   | Acme                                               |
| Ana         | Role `agent`, member of team Red                   |
| Ticket 1042 | Team Red, status `open`, version 7, edit version 7 |
| Plugin      | `csat` 1.2.0, active in Acme                       |

## 1. The request arrives

```
POST /api/v1/tickets/0197f0c2-0000-7000-8000-000000000005/close
If-Match: "7"
Idempotency-Key: "k1"

{ "resolution": "Replaced the cable" }
```

REST turns this into a call of `ticket.close`. An AI agent using MCP would reach the same action with the same input. ([RFC 6](./0006-rest-mcp-and-errors.md))

## 2. Checks before the database

- **Resolve:** the workspace is Acme, the person is Ana.
- **Admit:** her role contains `ticket.close`, and she is within her limits.
- **Validate:** `resolution` is text, and nothing unknown was sent.
- **Prepare:** no before hooks are registered.
- **Decide:** the risk is low, so it runs now. ([RFC 3](./0003-actions.md))

## 3. One transaction

This is the SQL of an early trial, shortened only in its values. We ran it on both databases. The tables have changed since: `sys_idempotency` is now `sys_request_key` ([RFC 23](./0023-running-an-action.md)), and `sys_commit`, `sys_change`, `sys_change_payload` and `sys_outbox` are as in [RFC 24](./0024-saving-records.md). The condition on the team is no longer a list of IDs: it asks for a seat of the member in that team, inside the same statement ([RFC 13](./0013-schema-files-and-the-model.md)). The order of the steps is the same:

```
BEGIN ISOLATION LEVEL READ COMMITTED;

INSERT INTO sys_idempotency (workspace_id, principal_id, action, request_key, input_hash, expires_at)
VALUES (:ws, :ana, 'ticket.close', 'k1', '\x01', now() + interval '24 hours');

SELECT * FROM ticket
WHERE workspace_id = :ws AND id = :ticket
  AND team_id IS NOT NULL AND team_id = ANY (:teams)
FOR UPDATE;

UPDATE ticket
SET edit_version = version + 1, version = version + 1, updated_at = now(),
    status = 'st_done', resolution = 'Replaced the cable'
WHERE workspace_id = :ws AND id = :ticket AND version = 7
  AND team_id IS NOT NULL AND team_id = ANY (:teams);

INSERT INTO csat__survey (workspace_id, id, created_at, updated_at, ticket_id)
VALUES (:ws, :survey, now(), now(), :ticket);

INSERT INTO sys_commit (workspace_id, id, at, action, subject_id, actor_id)
VALUES (:ws, :commit, now(), 'ticket.close', :ana, :ana);

INSERT INTO sys_change (workspace_id, commit_id, record_id, collection, version, operation, field_ids)
VALUES (:ws, :commit, :ticket, 'col_ticket01', 8, 'update', '["fld_tk_sta","fld_tk_res"]'),
       (:ws, :commit, :survey, 'col_csat_srv', 1, 'create', '["fld_cs_tic"]');

INSERT INTO sys_change_payload (workspace_id, commit_id, record_id, salt, before_after)
VALUES (:ws, :commit, :ticket, :salt, '{"status":["open","closed"]}'),
       (:ws, :commit, :survey, :salt, '{"ticket":[null,"..."]}');

INSERT INTO sys_outbox (workspace_id, id, commit_id, event_type, body, created_at)
VALUES (:ws, :event, :commit, 'ticket.closed', '{"id":"...","version":8}', now());

UPDATE sys_idempotency SET result = '{"id":"...","version":8,"status":"closed"}'
WHERE workspace_id = :ws AND principal_id = :ana AND action = 'ticket.close' AND request_key = 'k1';

COMMIT;
```

What each part does:

| Statement                  | Purpose                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| First `INSERT`             | Reserves the key, so a repeat cannot run twice                                                              |
| SELECT … FOR UPDATE        | Locks the ticket. Another team's ticket gives no row, so the reply is 404 ([RFC 4](./0004-access-rules.md)) |
| UPDATE ticket              | Checks version and access again. If no row changes, everything is undone                                    |
| Insert into `csat__survey` | The plugin's inside hook ([RFC 5](./0005-plugins.md))                                                       |
| `sys_commit`, `sys_change` | History: who, what and which fields ([RFC 7](./0007-history-events-jobs.md))                                |
| sys\_outbox                | The event to be sent on                                                                                     |
| Last `UPDATE`              | Saves the result for a repeat                                                                               |

## 4. The reply

```
HTTP/1.1 200 OK
ETag: "8"

{ "id": "0197f0c2-0000-7000-8000-000000000005", "version": 8, "status": "closed" }
```

## 5. Two hours later

1. The relay has read the outbox, put `ticket.closed` in the feed and created a job due in 2 hours.
2. A worker claims `csat.send-survey`. It runs as `csat.system`.
3. The ticket is still closed, so it asks `comm.notify` to send the email. ([RFC 7](./0007-history-events-jobs.md))

If Ana had reopened the ticket, the job would have ended without sending anything.

## 6. The customer answers

The customer opens the link and chooses 4. `csat.survey.submit` runs as `csat.system`, and saves the answer in the survey. The ticket does not change.

| csat.survey   | Before | After |
| ------------- | ------ | ----- |
| score         | empty  | 4     |
| version       | 1      | 2     |
| edit\_version | 1      | 2     |

The ticket is locked, and that does not matter: the survey is a record of its own. Nobody's open form is refused, because `version` and `edit_version` of the ticket stay 8.

## When something goes wrong

| What happens                         | Result                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| Ana sends the request twice          | The second gets the saved reply. One survey, one event                               |
| Someone changed the ticket first     | 412 with the current version. Nothing is saved                                       |
| Ana leaves out `resolution`          | 422, naming the field                                                                |
| The ticket belongs to team Blue      | 404                                                                                  |
| It is high priority with no assignee | 403: "Assign this ticket before closing it"                                          |
| The plugin's hook throws             | 409. The ticket stays open                                                           |
| The server dies before the commit    | Nothing was saved. Ana's repeat runs normally                                        |
| The server dies after the commit     | Everything was saved. Her repeat gets the stored reply                               |
| The mail service is down             | The job is retried. The ticket stays closed                                          |
| The worker dies after sending        | The job runs again with the same ID, so a service that accepts keys drops the repeat |
