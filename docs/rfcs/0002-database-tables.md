# RFC 2: Database tables

**Status:** Accepted on December 22, 2026. **Builds on:** DAT-01, DAT-06, DAT-08, DAT-24, TEN-02. **Needs:** [RFC 1](./0001-schema-files.md).

Every collection becomes one ordinary table with real columns, in both databases. The framework's own tables sit beside them with a `sys_` prefix.

The tables and the transaction in this section were run on PostgreSQL 16.16 and MariaDB 10.11.14, with a column `csat_score` where `csat_skip` stands now. The minimum MariaDB version is 11.8, so they must be run again there.

_Tables of the example. The plugin's parts are shaded: every arrow is a foreign key, and every key starts with the workspace_

```mermaid
flowchart TD
  message["message<br/>ticket_id, body<br/>never edited"] --> ticket
  survey["csat__survey (plugin)<br/>ticket_id, score<br/>one per ticket"] --> ticket
  ticket["ticket<br/>number, subject, priority, status, resolution<br/>requester_id, team_id, assignee_id<br/>csat_skip (plugin)"]
  ticket --> customer
  ticket --> team
  ticket --> member["sys_member"]
  subgraph F["Written with every change, by the framework. No foreign keys, so old history can be dropped by month"]
    H["sys_commit, sys_change, sys_change_payload, sys_outbox, sys_idempotency"]
  end
```

## The ticket table

PostgreSQL:

```
CREATE TABLE ticket (
  workspace_id  uuid         NOT NULL,
  id            uuid         NOT NULL,
  version       bigint       NOT NULL DEFAULT 1,
  edit_version  bigint       NOT NULL DEFAULT 1,
  created_at    timestamptz(3) NOT NULL,
  updated_at    timestamptz(3) NOT NULL,
  number        bigint       NOT NULL,
  subject       varchar(512) COLLATE "C" NOT NULL,
  priority      varchar(64)  COLLATE "C" NOT NULL DEFAULT 'normal',
  requester_id  uuid         NOT NULL,
  team_id       uuid,
  assignee_id   uuid,
  resolution    text,
  status        varchar(64)  COLLATE "C" NOT NULL DEFAULT 'st_open',
  csat_skip     boolean      NOT NULL DEFAULT false,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, number),
  FOREIGN KEY (workspace_id, requester_id) REFERENCES customer (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, team_id)      REFERENCES team (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, assignee_id)  REFERENCES sys_member (workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX ticket_team_status ON ticket (workspace_id, team_id, status, updated_at, id);
CREATE INDEX ticket_requester   ON ticket (workspace_id, requester_id, created_at, id);

CREATE TABLE csat__survey (
  workspace_id  uuid   NOT NULL,
  id            uuid   NOT NULL,
  version       bigint NOT NULL DEFAULT 1,
  edit_version  bigint NOT NULL DEFAULT 1,
  created_at    timestamptz(3) NOT NULL,
  updated_at    timestamptz(3) NOT NULL,
  ticket_id     uuid   NOT NULL,
  score         bigint,
  comment       text,
  answered_at   timestamptz(3),
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, ticket_id),
  FOREIGN KEY (workspace_id, ticket_id) REFERENCES ticket (workspace_id, id) ON DELETE RESTRICT
);
```

MariaDB differs only in column types, text comparison and how indexes are written:

```
CREATE TABLE ticket (
  workspace_id  uuid         NOT NULL,
  id            uuid         NOT NULL,
  version       bigint       NOT NULL DEFAULT 1,
  edit_version  bigint       NOT NULL DEFAULT 1,
  created_at    datetime(3)  NOT NULL,
  updated_at    datetime(3)  NOT NULL,
  number        bigint       NOT NULL,
  subject       varchar(512) NOT NULL,
  priority      varchar(64)  NOT NULL DEFAULT 'normal',
  requester_id  uuid         NOT NULL,
  team_id       uuid,
  assignee_id   uuid,
  resolution    mediumtext,
  status        varchar(64)  NOT NULL DEFAULT 'st_open',
  csat_skip     boolean      NOT NULL DEFAULT false,
  PRIMARY KEY (workspace_id, id),
  UNIQUE KEY ticket_number (workspace_id, number),
  KEY ticket_team_status (workspace_id, team_id, status, updated_at, id),
  KEY ticket_requester (workspace_id, requester_id, created_at, id),
  FOREIGN KEY (workspace_id, requester_id) REFERENCES customer (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, team_id)      REFERENCES team (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, assignee_id)  REFERENCES sys_member (workspace_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
```

| PostgreSQL               | MariaDB                           | Reason                     |
| ------------------------ | --------------------------------- | -------------------------- |
| timestamptz(3)           | `datetime(3)`, always UTC         | Same precision on both     |
| `COLLATE "C"` per column | `utf8mb4_nopad_bin` for the table | Text compares the same way |
| text                     | mediumtext                        | Same size limit            |

## Naming

| Thing                  | Rule                       | Example        |
| ---------------------- | -------------------------- | -------------- |
| Your collection        | Its first name             | ticket         |
| A plugin's collection  | Key, two underscores, name | csat\_\_survey |
| A field a plugin adds  | Key, one underscore, name  | csat\_skip     |
| A relation             | Field name plus `_id`      | team\_id       |
| The framework's tables | sys\_                      | sys\_commit    |

- A later rename does not change the table or column. The model keeps the link.
- A collection cannot be named `sys`, start with `sys_` or contain two underscores.
- Every name is quoted in generated SQL (DAT-45). Our first draft had a column called `key`, which MariaDB refused because the word is reserved. Users will pick names like `order` and `group`, so quoting is not optional.
- State and option values are stored by ID or key, never by label.

## The framework's tables

| Table                        | Holds                                              | Kept                    |
| ---------------------------- | -------------------------------------------------- | ----------------------- |
| sys\_workspace               | State and epoch of each workspace in this database | While it exists         |
| sys\_member                  | People and agents in the workspace                 | While they are members  |
| `sys_role`, `sys_assignment` | Custom roles, and who has which role               | Until removed           |
| sys\_commit                  | One row per completed action: who, what, when, why | 400 days                |
| sys\_change                  | One row per record changed by it                   | 400 days                |
| sys\_change\_payload         | Old and new values, removable                      | 90 days                 |
| sys\_outbox                  | Work and events waiting to be sent on              | 7 days after completion |
| `sys_job`, `sys_timer`       | Background work and future work                    | 7 days after completion |
| sys\_idempotency             | Results of recent requests, for safe repeats       | 24 hours                |
| sys\_migration               | Which schema steps have run                        | Always                  |

The control plane has its own tables: the workspace directory, where each one is stored, active plugins and encrypted workspace keys. They are never joined with the tables above.

```
CREATE TABLE sys_outbox (
  workspace_id uuid        NOT NULL,
  id           uuid        NOT NULL,
  commit_id    uuid        NOT NULL,
  event_type   varchar(190) NOT NULL,
  body         jsonb       NOT NULL,
  created_at   timestamptz(3) NOT NULL,
  relayed_at   timestamptz(3),
  done_at      timestamptz(3),
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE sys_commit (
  workspace_id uuid        NOT NULL,
  id           uuid        NOT NULL,
  at           timestamptz(3) NOT NULL,
  action       varchar(190) NOT NULL,
  subject_id   uuid,
  actor_id     uuid,
  cause        varchar(190),
  depth        smallint    NOT NULL DEFAULT 0,
  position     bigint,
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE sys_change (
  workspace_id uuid        NOT NULL,
  commit_id    uuid        NOT NULL,
  record_id    uuid        NOT NULL,
  collection   varchar(64) NOT NULL,
  version      bigint      NOT NULL,
  operation    varchar(16) NOT NULL,
  field_ids    jsonb       NOT NULL,
  payload_hash bytea,
  PRIMARY KEY (workspace_id, commit_id, record_id)
);
CREATE TABLE sys_change_payload (
  workspace_id uuid        NOT NULL,
  commit_id    uuid        NOT NULL,
  record_id    uuid        NOT NULL,
  salt         bytea       NOT NULL,
  before_after jsonb       NOT NULL,
  PRIMARY KEY (workspace_id, commit_id, record_id)
);
CREATE TABLE sys_idempotency (
  workspace_id uuid        NOT NULL,
  principal_id uuid        NOT NULL,
  action       varchar(190) NOT NULL,
  request_key  varchar(190) NOT NULL,
  input_hash   bytea       NOT NULL,
  result       jsonb,
  expires_at   timestamptz(3) NOT NULL,
  PRIMARY KEY (workspace_id, principal_id, action, request_key)
);
```

## Rules

- `workspace_id` is the first column of every key and every foreign key. A row cannot point into another workspace, even if the code has a fault.
- Foreign keys always use `RESTRICT`. The framework performs unlink and cascade itself, so each removed record is recorded.
- `edit_version` is set before `version` in the same `UPDATE`. The result then does not depend on whether an engine uses old or new values in later assignments.
- History tables have no foreign keys. They are split by month and old months are dropped.

## Rejected

- **One generic table with JSON for every collection.** Simple to change, but slow to filter and impossible to protect with foreign keys.
- **A separate table for fields added by plugins.** Cleaner to remove, but every list would need a join. In a test, a list with fields of three plugins then took about twice as long, and 20 added columns cost nothing that could be seen (ADR 4).

## Open

- Does the plugin column on `ticket` survive upgrades and removal without trouble? The prototype must answer this.
- Splitting history by month on the record ID worked on both databases. It has not been tested with real volume.

## Changes

- 2026-12-22: `csat_score` became `csat_skip`, because the score stays in `csat.survey` (DAT-46, ADR 3).
- 2026-12-23: the tables for history and the outbox are those of RFC 24, and the one for repeat keys is that of RFC 23. History is not split by month.
