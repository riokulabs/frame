# 10. Operations

Operations covers running the system reliably once it is built.

## Main parts

| Part               | What it covers                              |
| ------------------ | ------------------------------------------- |
| Deployment         | Images, environments and rolling releases   |
| Migrations         | Schema changes across one or many databases |
| Observability      | Logs, metrics, traces and health            |
| Backup and restore | Whole system or one workspace               |
| Scaling            | Processes, replicas, clusters and shards    |
| Maintenance        | Cleanup, reindexing and capacity            |

## Connects to

- **Data** supplies migrations and consistency rules.
- **Tenancy** supplies the list of databases to run against.
- **Evolution** decides what an upgrade must keep working.

## Direction so far

- Migrations are a separate deploy step and never run at startup.
- Each release works with the previous and current schema.
- Failover belongs to database tools, not the framework.

## Detail pages

- Deployment and migrations: the basic deploy steps and starting budgets
- Running the system: deployment shapes, health, shutdown, sizing, maintenance and load tests
- Observability and support: traces, metrics, logs, alerts and the support bundle
- Backup and recovery: restoring a server or one workspace, and recovery targets
- Fleet migrations: safe schema changes on each engine, many databases and upgrade order
