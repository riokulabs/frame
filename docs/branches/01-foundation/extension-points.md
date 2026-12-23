# Extension points

A plugin can change another only at points its owner published. There is no patching. Every point has an ID, a version, typed input and output, and one owner.

## Four kinds

| Kind         | Contributors      | Example                           | On conflict                     |
| ------------ | ----------------- | --------------------------------- | ------------------------------- |
| Capability   | One provider      | core.search                       | The application chooses         |
| Registry     | Many, by key      | Field types, edges, admin screens | A duplicate key fails the build |
| Hook         | Many, ordered     | Check a ticket before closing     | Order is declared               |
| Subscription | Many, independent | Send mail after closing           | None. Each has its own retries  |

Backstage [recommends many small extension points over a few large ones](https://backstage.io/docs/backend-system/architecture/extension-points/). So do we.

## Hooks on an action

Every action (BEH-01) offers two places in its pipeline (FND-12, BEH-06). A third hook follows the data instead of the action. Work after the save is a subscription, not a hook: it runs as a job, at least once, and may call outside systems.

|                | Before                    | Inside                                   |
| -------------- | ------------------------- | ---------------------------------------- |
| Runs           | Before the transaction    | In the transaction, after the main write |
| May            | Amend input, refuse, hold | Read, write more records, refuse         |
| May not        | Write records             | Call outside systems                     |
| Runs how often | Once per call             | Again on each retry (DAT-07)             |
| Default limit  | 2 s each, 5 s in total    | 250 ms each, 1 s in total                |
| On failure     | Action fails              | Action fails and rolls back              |

The order of one call is: parse, authorize, before hooks, validate again, open transaction, load and check version, main write, inside hooks, change hooks, commit record and outbox, commit. Subscriptions then run as jobs.

- [S-051](../../specs/S-051-run-an-action.md) decides what a caller sees when a hook refuses, fails or takes too long.
- **Amendments** are typed changes, not a mutated object. They cannot change the target of the action, or the version that the caller has seen. They are validated again and recorded with the plugin's key as cause. The caller's field limits do not apply to them, because the plugin is trusted code.
- **Checks that depend on stored data belong inside.** Data can change between a before hook and the commit. A hook that refuses returns 409 with the code action.refused, the hook’s ID and its message (CON-16).
- A before hook that only enriches input may set `optional: true`. Its failure is then logged and skipped. Inside hooks have no such setting.
- An inside hook that runs another action joins the same transaction. Nested calls may go 8 deep. Automation hops are counted separately and stop at 5 (BEH-05). Hooks, subscriptions and jobs of a plugin run as the plugin’s own system role, which its manifest declares in runsAs (FND-20). Hooks of the application run with the rights of the action they belong to.
- There is no "after commit, best effort" hook, because lost work would go unnoticed.
- Bulk actions call hooks with a batch, so 200 records do not mean 200 calls. Each record still gets its own result ([S-063](../../specs/S-063-change-many-records-in-one-go.md)). A subscription may declare a delay, fixed or from a setting. Its job checks the record again when it runs (BEH-20).
- Reads have no hooks. A per-record read hook would undo compiled access (AUT-02). Plugins add computed fields or access conditions instead.

## Change hooks

`onChange(collection, fields)` runs inside the transaction whenever one of the named fields changes. It also sees bulk work, imports and writes by other plugins, which action hooks would miss. Clocks, counters and search copies need this.

- It runs after the inside hooks, with the values before and after, and once per batch.
- It may read, write and refuse. It has the same limits and failure rule as an inside hook.
- Its own writes can trigger other change hooks. They count toward the nesting limit of 8.
- It must name its fields. A hook on every field of a collection is refused.
- Raw SQL does not trigger it.

## Limits are not a sandbox

A hook gets an abort signal, and the framework stops waiting for it. JavaScript in the same process cannot be forced to stop. A blocked event loop is measured and blamed on the hook that was running. The test kit fails any hook that opens an outside connection inside a transaction.

## Ordering

A hook may say it runs before or after another hook, by ID. Remaining ties follow the hook ID. A cycle fails the build. The application cannot change the order yet, and the lock file does not show it yet ([S-013](../../specs/S-013-lock-what-was-resolved.md)). There are no numeric priorities.

What a plugin can add, including fields and operators, is on the page "Fields, types and other additions".

## Depends on

- FND-09: separates single providers from many contributors.
- DAT-07: makes inside hooks repeatable.
- BEH-01, BEH-02: give hooks an action and a durable outbox.
- BEH-06: fixes the pipeline that runs the hooks.
- AUT-02: rules out read hooks.

## Affects

- Behavior: the pipeline must provide these places, amendments and batches.
- Developer experience: the test kit must check hook rules.
- Evolution: each extension point is a public contract (EVO-02).
