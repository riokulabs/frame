# Deployment and migrations

Schema changes are a separate deploy step that can resume after a failure. [S-023](../../specs/S-023-plan-a-migration.md) decides how a migration is planned, and [S-027](../../specs/S-027-run-a-migration.md) how it runs.

1. The `migrate` role runs before new application code starts. Web and worker processes never change schema.
2. A lease ensures one runner per database.
3. Each step is journaled, so a failed run resumes from a known point.
4. Releases expand first and contract later. Application code must work with the previous and current schema.
5. Slow or destructive steps are flagged in the pull request.

Galera’s default DDL method [blocks the whole cluster](https://mariadb.com/docs/galera-cluster/galera-management/general-operations/performing-schema-upgrades-in-galera-cluster.md) while it runs. Large changes therefore need small steps or a planned rolling upgrade.

Failover belongs to MaxScale, ProxySQL or Patroni, not the framework.

Schema has no in-app branches. It lives in Git, so environments are deployments. Content moves between them by export and import with stable IDs.

## Proposed budgets

These are starting targets to test, not measurements.

| Measure                               | Target                            |
| ------------------------------------- | --------------------------------- |
| Idle memory per web process           | Under 256 MB                      |
| Required services                     | One SQL database and file storage |
| Schema changes at application startup | None                              |
