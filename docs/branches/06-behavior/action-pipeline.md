# Action pipeline and composition

An action either saves everything and queues its effects, or changes nothing. Outside work is a job or a workflow. Numbers are starting defaults.

## What an action declares

[S-022](../../specs/S-022-define-actions.md) has the exact list: name, summary, input, output, what it writes, calls and emits, its risk, and the system role it may run with. Its permission has the action's name and covers these writes. Any other write is refused (BEH-19).

A definition cannot state these yet: a version other than 1, a sign-in strength, scarce resources, a longer life for its keys, and that it has no dry run.

## The steps

[S-051](../../specs/S-051-run-an-action.md) says what callers can rely on, and which error comes first. This is the way there.

| Step        | What happens                                                                                                                                                                                               | If it fails                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1. Resolve  | Find the version. Fix workspace, subject, actor, cause, deadline and one value for "now"                                                                                                                   | 404 or 410                        |
| 2. Admit    | Check rate, budget, general permission and sign-in strength                                                                                                                                                | 429 or 403                        |
| 3. Validate | Check input against the schema. Unknown fields are refused (CON-03)                                                                                                                                        | 422                               |
| 4. Prepare  | Look up the idempotency key, and test that the caller may read what they name. Then before hooks and slow reads run once, outside the transaction. Typed amendments are validated again. A hook may refuse | Replay, 404 or 409 action.refused |
| 5. Decide   | Work out the risk: run, hold or refuse                                                                                                                                                                     | `held` or 403                     |
| 6. Open     | Begin the transaction and insert the idempotency key                                                                                                                                                       | Replay, 409 or 422                |
| 7. Load     | Lock targets in ID order, with access in the query (AUT-02). Check versions and guards                                                                                                                     | 404, 409 or 412                   |
| 8. Allocate | Update one guard row per scarce resource, then check with a current read                                                                                                                                   | 409                               |
| 9. Run      | Record writes (DAT-19), `onChange` hooks last, after inside hooks, so they see every change                                                                                                                | Roll back                         |
| 10. Commit  | Save commit record, outbox rows and timers with the data (DAT-13)                                                                                                                                          | Retry or fail                     |
| 11. Reply   | Return the output. The relay delivers effects                                                                                                                                                              | Caller retries with its key       |

A deadlock or serialization error repeats steps 6 to 10, at most 3 times. New IDs and "now" stay the same on each attempt. "Now" comes from a clock that tests can control.

Reads use steps 1 to 3 and one query with access built in.

## Allocation

Step 8 is skipped unless the action declares a resource. It gives out a period, quantity or unique value once (UCS-02, a prototype).

- Guard rows are locked after the target records, in ID order, at most 20 per action.
- The allocation is saved in the same transaction as the booking or order.
- A temporary hold stores its expiry. Step 8 ignores expired holds, so a late cleanup timer never blocks a sale or causes a double booking.
- A dry run performs the check, then releases it. It reserves nothing, and neither does a `held` action. An action that must keep a place while waiting creates a temporary hold first.

## Idempotency keys

The key is saved in the same transaction as the data (CON-07), so a crash cannot leave a key with no work behind it.

[S-051.2](../../specs/S-051-run-an-action.md) has the cases: finished, still running, failed, and another input with the same key. A key counts for 24 hours.

The error codes follow the current [IETF draft](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.html), which is not yet an RFC. A create may also carry a UUIDv7 made by the client. For whoever created the record and may still read it, a repeat with the same content counts as done. Everybody else gets `data.conflict` ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)).

## Actions that call actions

`ctx.run(action, input)` joins the caller's transaction. The child validates its input and checks permission as the same principal. The build warns when a role can run an action but not one that it calls.

- There is no partial rollback. If a child fails, the whole call fails, even if the caller catches the error.
- An action that needs more rights declares `runsAs` with a named system role. `inspect` lists these.
- Nested calls may be 8 deep. Automation hops, which are reactions between transactions, have their own limit of 5.
- The record limit for one transaction covers all children. Larger work is a bulk operation.

A child that may fail alone is queued with `ctx.enqueue`.

## Work across systems

1. An action saves the intent, for example `payment: requested`, and queues a job.
2. The job calls the outside system with a key made from the job ID.
3. A second action saves the result or starts the compensation.

Compensation is an ordinary action and never erases history. If it fails for good, a person is told. The workflow plugin manages longer chains (BEH-15).

## Dry run

A dry run performs steps 1 to 10, returns changes, queued effects and versions, then rolls back. Every action has one, because DAT-07 already bans outside effects in `run` ([S-051.5](../../specs/S-051-run-an-action.md)). AIN-07 sets its limits.

## Held actions

`held` is a normal result with an operation ID. The core stores the exact request: action and version, input, record versions, plan, requester and expiry. After approval it passes through all steps again. The approver never lends rights, and an action can demand a second person (AUT-13).

A plugin supplies the inbox and policy through `core.holds`. Without a provider, an action that must be held is refused.

## Bulk actions

[S-063](../../specs/S-063-change-many-records-in-one-go.md) decides: the selection is fixed at the start, each record is checked again and gets its own result, and "all or none" is possible. A bulk change can be stopped, and the rest done later. It has no pause.

Import is a recognized cause. It can skip rules and notifications, but not validation, access, `onChange` or audit.

## Changing an action

None of this exists yet: every action has version 1 ([S-022](../../specs/S-022-define-actions.md)). The plan (BEH-08): an added optional input is compatible. Other changes need a new major version, such as `ticket.close@2`.

- Stored work keeps the action name, major version and a format number (EVO-12).
- The new version supplies `upgradeInput`, or the old handler stays.
- A worker claims only versions it knows.
- `check` stops the deploy if stored work still needs a removed version.

## Depends on

- BEH-01, BEH-02: one definition and an outbox row in the transaction.
- DAT-07, DAT-13, DAT-19: repeatable closures, commit record and record writes.
- AUT-02, AUT-13: access in the query, a second person where the action demands one.
- UCS-02: guard rows.

## Affects

- FND-12: hook places and order.
- CON-07: key storage, status codes, saved results and operation IDs.
- EVO-12: format numbers on stored work.
- AIN-06, AIN-07: approvals and plans use this pipeline.
- EXP: approval inbox, bulk results and plan view.
- OPS-01: a deploy is blocked by an action version in use.
