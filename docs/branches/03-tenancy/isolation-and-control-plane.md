# Isolation and control plane

Isolation is a placement setting for each workspace, so shared and isolated tenants use the same code, keys and queries.

| Mode     | Data location                                | Best for                           |
| -------- | -------------------------------------------- | ---------------------------------- |
| Shared   | Shared tables, separated by `workspace_id`   | Many small tenants                 |
| Isolated | Its own database, optionally its own cluster | Compliance, large or noisy tenants |

Isolated mode separates data, not compute. Tenants still share processes and plugins, so a customer who needs full isolation gets a separate deployment. Shared identities also stay in the control plane, so strict data residency needs a separate user system or a regional deployment.

## Data rules

- `workspace_id` exists in both modes, which keeps queries identical and lets workspaces move.
- Primary, foreign and unique keys on workspace data include it. The database then rejects cross-workspace relations.
- Global collections live only in the control plane and cannot have foreign keys into workspace data.
- A single-tenant application gets one default workspace automatically.

## Control plane and system workspace

The control plane is logically separate: it has its own tables, migration journal and connection name, and no query joins across it. With many tenants it uses its own database. A single-tenant application may keep it in the same physical database. It stores the workspace directory: where each workspace is, and its state. The schema version and global identities are planned.

It is administered through a reserved **system workspace**. Platform operators are ordinary users with a membership there, so operator access uses the same roles, sessions and audit log as everything else.

A system membership grants platform actions such as creating a workspace or running migrations. It does **not** grant access to tenant data. An operator who needs that is added as a member, by a member of that workspace who has the right to do so ([S-028.2](../../specs/S-028-place-workspaces.md)). A time-limited, audited support grant is planned.

## Operating many databases

- **Migrations** run on the shared database first, then on the isolated ones, one after another. If one of those fails, the others are still done ([RFC 35](../../rfcs/0035-workspaces.md)). Each database has its own journal. A canary workspace that goes first is planned.
- **Connections** multiply by replicas and databases. Pools open on demand and evict idle entries. Each database has a pool of its own, on both engines (TEN-13). On PostgreSQL, PgBouncer sits in front of large fleets.
- **Moves** between placements copy, verify and switch. Version 1 accepts a short read-only window.
