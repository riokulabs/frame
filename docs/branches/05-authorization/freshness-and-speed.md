# Freshness and speed of access rules

A removed permission stops working on the next request, on every replica. Two small version numbers make that possible without rebuilding access each time.

## Two versions

| Version                  | Raised when                                           | Stored on                  |
| ------------------------ | ----------------------------------------------------- | -------------------------- |
| Workspace policy version | A role, restriction, group role or scope tree changes | One row for each workspace |
| Member access version    | A member's status, roles or groups change             | The `member` row           |

Code-defined roles add a third part, the build ID, which is fixed for each process.

Each change raises its version in the same transaction. Each request reads both in one query by key. If they match the cached copy, the replica uses its compiled access. If not, it loads the member's grants again. A lost message between replicas therefore cannot keep old access alive.

This costs a single read by key, plus the round trip to the database.

## Old access with new data

A known danger is old permissions applied to newer content. For example, someone is removed from a project and a secret is then added to it. [OpenFGA](https://openfga.dev/blog/query-consistency-options-announcement) lets callers skip its cache, but says it has no token that ties a check to a write.

We avoid most of this because roles and records share one database. The rule is simple: **access is never read from a copy older than the data.**

- Access versions and data come from the same connection when the read goes to a replica. Both are then equally old.
- Otherwise access comes from the primary.
- A write reads the versions again inside its transaction.
- On Galera, access versions use a causal read, which waits for earlier writes from other nodes.
- Shared users belong to the control plane, which may be another database. Session checks always use its primary.

A write that already passed its check may finish while access is being removed. It counts as having happened first.

## How long old access can last

| Path                                        | Longest delay                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Normal request                              | None. If the session store is down, a central sign-out can wait 15 minutes                               |
| Read marked as eventual                     | Replica delay, for both data and access                                                                  |
| Live connection                             | 30 seconds                                                                                               |
| Bulk job                                    | One batch                                                                                                |
| OAuth access token                          | None, because the member is still checked                                                                |
| Personal token of a user disabled centrally | None. If it cannot be looked up, the request fails ([S-061.4](../../specs/S-061-the-life-of-a-token.md)) |
| File link already issued                    | 5 minutes                                                                                                |

## Many roles

One permission can come from many grants with different conditions. Early tests on both engines showed this:

- Pages stay fast, because matching records are found early.
- Exact counts grow with the number of conditions.
- Merging grants helps when they differ only in their teams.

The compiler therefore reduces grants in this order:

1. If a grant has no condition, drop the conditional ones that cover no extra fields.
2. Remove duplicates.
3. Combine grants that differ only in one list of values.
4. Put shared parts in front, so indexes can be used.

Conditional grants left after merging are limited to 50 for each permission and person. A change that would pass the limit is refused when saved, and `explain` names the roles. If a directory change passes it anyway, access keeps working and the workspace is warned.

## Budgets

| Work                                       | Target at the 95th percentile     |
| ------------------------------------------ | --------------------------------- |
| Load cached access                         | 1 ms plus one database round trip |
| Build access after a change, 50 roles      | 20 ms                             |
| Compile a new query plan                   | 10 ms                             |
| Extra time for a page of 50, 20 conditions | 5 ms                              |
| Memory for each cached member              | 10 KB                             |

These are targets to test, not results. The plan cache is keyed by the reduced rules, not by role names, so two members with different roles but the same effect share a plan.

## What we take from another engine

- **OpenFGA:** freshness needs a rule, not a hope. We take the lesson without the separate service.

## Depends on

- AUT-02: access is compiled into the plan.
- DAT-01, DAT-09: both engines, and declared read consistency.
- DAT-15: Galera needs causal reads.
- IDN-02: member status and roles sit beside the data.
- TEN-02: versions belong to one workspace.

## Affects

- IDN-04: sessions stay small because access is read separately.
- Behavior: the cache contract must accept access versions in its keys.
- Data: the replica router must send access and data to one connection.
- Operations: alert on plan cache misses and members near the limit.
