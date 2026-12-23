# Sharing, grouping and limits

Workspaces are flat and share nothing by default. Grouping, shared content and cross-workspace reports are explicit features above that boundary, never queries through it (TEN-05, TEN-11).

## No nested workspaces

A workspace cannot contain another workspace. Nesting would force every key, access rule, limit and move to handle a tree. It would also blur who owns the data.

An **organization** is an optional group in the control plane. It can hold billing, a shared plan, common sign-in settings and a list of workspaces. It does not pass down roles or records.

| Need                              | Answer                                                     |
| --------------------------------- | ---------------------------------------------------------- |
| Departments with different access | Teams and record rules inside one workspace                |
| An agency with many clients       | One organization, one workspace per client                 |
| Regions with separate data        | One workspace per region, placed there                     |
| Common settings                   | A template applied by an action, with differences reported |
| A marketplace with many sellers   | One workspace, with sellers as groups (UCS-05)             |
| One person in many workspaces     | One identity with several memberships                      |

An organization administrator gets access to a workspace only through a normal membership. Only a member of that workspace with the right to do so can add it ([S-028.2](../../specs/S-028-place-workspaces.md)), and each one is audited.

## Global collections

A global collection holds platform data that all workspaces read, such as countries or product plans. It lives in the control plane.

- Every workspace can read them, for members whose role allows it ([S-024](../../specs/S-024-keep-workspaces-apart.md)). Only system workspace members with the right permission can write.
- A workspace record stores the global record's ID, without a foreign key. The field type marks it as a weak reference. A write checks that the global record exists and is not retired.
- Reads go through a cache with a 60 second age. The query planner fetches global records in a second step, so a workspace query cannot filter or sort by their fields.
- A deleted global record is marked retired and stays readable. This prevents broken references.
- An opt-in copy in each data database can come later, for collections that need local joins. The control plane outbox would feed it.

## Shared content

Sharing between workspaces is a published copy.

1. The source workspace publishes a set of records to a named channel.
2. Another workspace subscribes. Both sides must agree, and the subscriber's administrator chooses which principal owns the copies.
3. A job applies each update in the subscriber workspace through normal actions. Validation, limits and audit all apply.
4. Each copy stores its origin ID and origin version. Copies are locked by default. Unlocking one stops further updates to it.

Withdrawing content sends a removal request. The subscriber's policy decides whether to delete, archive or keep the copy. This feature is a plugin. The core supplies stable IDs, commit records and actions.

## Reports across workspaces

There is no request that joins several workspaces. Two routes replace it:

- **Fan-out job:** a plugin, after version 1. It runs one approved query in each workspace, checks access in each, and combines the results. It runs at low priority with at most 4 databases at a time. The result lists any workspaces that were skipped.
- **Export stream:** sends commit records to a reporting database or warehouse. This is the right choice for frequent or heavy analysis.

Platform operators see usage counts through the system workspace. They do not see tenant content.

## Limits and plans

The core has one limits service with three kinds of limit (TEN-14). [S-056](../../specs/S-056-too-much-at-once.md) decides what a caller sees at a limit. Limits are defined in one catalog, and the Limits and fairness page holds the default values (SHR-02).

| Kind        | Example                   | How it is counted               | Accuracy                                                                                                   |
| ----------- | ------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Rate        | Requests, AI calls        | Token bucket                    | Each server counts by itself, so three servers allow up to three times as many. Exact with a shared driver |
| Concurrency | Running queries, jobs     | Slots with leases               | Close to exact                                                                                             |
| Stock       | Records, storage, members | Usage counters updated by a job | Up to 60 seconds behind                                                                                    |

- An action or plugin declares a limit name and unit. The deployment sets the values.
- A plan is a named set of values in the control plane. A workspace can override single values, with an expiry date.
- Billing is a plugin. It changes the plan or sets a state, and the core knows nothing about prices.
- Each limit has a soft level that warns and a hard level that refuses. Errors give the limit name, the current use and the reset time.
- A stock limit never blocks reads, deletes or exports. A customer over the limit can always get data out or reduce it.

## Noisy neighbors

Protection comes in layers, in this order:

1. Query cost rules reject unindexed filters, deep population and large pages before SQL runs.
2. A request query stops after 5 seconds. A job query stops after 60 seconds.
3. One workspace can hold at most half of a shared pool when others are waiting, and all of it when nobody is.
4. Workers choose the next job by workspace in turn, not by age alone. The job share applies only while other workspaces wait. A separate hard cap is optional. A large import cannot block another workspace's reminder.
5. Usage is recorded for each workspace, so an operator can see who causes load.
6. The final step is a move to a quieter or isolated placement.

These rules cannot prevent every effect inside one database server. Shared buffers and disk are still shared. Only a separate server removes that.

## Single-tenant applications

Single mode creates one `default` workspace, skips resolvers and hides workspace controls (TEN-15). `workspace_id` remains in every key, so changing to many workspaces later needs no data migration.

The control plane is always logically separate. With many tenants it has its own database. In single mode its tables can share the application's physical database. They still have their own migration journal and connection name, and no query joins across them. Moving them out later is a copy and a configuration change.

## Depends on

- TEN-01, TEN-03: the flat boundary and the control plane.
- DAT-05, DAT-13: stable IDs and commit records support copies and streams.
- IDN-02: records reference members, so copied content needs a local owner.
- BEH-01, BEH-03: copies and fan-out run as actions and jobs.
- SHR-01: limits per workspace are an agreed rule.

## Affects

- SHR-02: the catalog supplies the values that this service enforces.
- Identity: one identity with several memberships replaces nesting.
- Data: the query planner needs weak references to global collections.
- Behavior: the job driver must pick work fairly between workspaces.
- AI: token and tool budgets use the same limits service.
- Plugins: billing, content sharing and organization tools are plugins.
