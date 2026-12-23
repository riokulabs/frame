# Action pipeline and composition

An action either saves everything and queues its effects, or changes nothing. Outside work is a job or a workflow. Numbers are starting defaults.

## What an action declares

- Name and major version, input and output. Its permission has the action's name
- Collections and fields it may write, and named events it may emit. Permission for the action covers these writes, and any other write is refused (BEH-19)
- Risk, which may depend on the input, and any sign-in strength it needs
- Scarce resources it allocates
- Whether it accepts many records at once
- Key lifetime: 24 hours, or up to 30 days
- A written reason if it cannot support dry run

## The steps

| Step        | What happens                                                                                                           | If it fails                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1. Resolve  | Find the version. Fix workspace, subject, actor, cause, deadline and one value for "now"                               | 404 or 410                  |
| 2. Admit    | Check rate, budget, general permission and sign-in strength                                                            | 429 or 403                  |
| 3. Validate | Check input against the schema. Unknown fields are refused (CON-03)                                                    | 422                         |
| 4. Prepare  | Before hooks and slow reads run once, outside the transaction. Typed amendments are validated again. A hook may refuse | 409 action.refused          |
| 5. Decide   | Work out the risk: run, hold or refuse                                                                                 | `held` or 403               |
| 6. Open     | Begin the transaction and insert the idempotency key                                                                   | Replay, 409 or 422          |
| 7. Load     | Lock targets in ID order, with access in the query (AUT-02). Check versions and guards                                 | 404, 409 or 412             |
| 8. Allocate | Update one guard row per scarce resource, then check with a current read                                               | 409                         |
| 9. Run      | Record writes (DAT-19), `onChange` hooks last, after inside hooks, so they see every change                            | Roll back                   |
| 10. Commit  | Save commit record, outbox rows and timers with the data (DAT-13)                                                      | Retry or fail               |
| 11. Reply   | Return the output. The relay delivers effects                                                                          | Caller retries with its key |

A deadlock or serialization error repeats steps 6 to 10 a few times. New IDs and "now" stay the same on each attempt. "Now" comes from a clock that tests can control.

Reads use steps 1 to 3 and one query with access built in.

## Allocation

Step 8 is skipped unless the action declares a resource. It gives out a period, quantity or unique value once (UCS-02, a prototype).

- Guard rows are locked after the target records, in ID order, at most 20 per action.
- The allocation is saved in the same transaction as the booking or order.
- A temporary hold stores its expiry. Step 8 ignores expired holds, so a late cleanup timer never blocks a sale or causes a double booking.
- A dry run performs the check, then releases it. It reserves nothing, and neither does a `held` action. An action that must keep a place while waiting creates a temporary hold first.

## Idempotency keys

The key is saved in the same transaction as the data (CON-07), so a crash cannot leave a key with no work behind it.

| Case                               | Result                                                   |
| ---------------------------------- | -------------------------------------------------------- |
| Same key and input, finished       | The saved result, if the caller may still run the action |
| Same key, different input          | 422                                                      |
| Same key, first call still running | Wait up to 2 seconds, then 409                           |
| First call rolled back             | The retry runs                                           |

The error codes follow the current [IETF draft](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.html), which is not yet an RFC. A create may also carry a UUIDv7 made by the client. A repeat with the same ID and content counts as done.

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

A dry run performs steps 1 to 10, returns changes, queued effects and versions, then rolls back. It works by default, because DAT-07 already bans outside effects in `run`. AIN-07 sets its limits.

## Held actions

`held` is a normal result with an operation ID. The core stores the exact request: action and version, input, record versions, plan, requester and expiry. After approval it passes through all steps again. The approver never lends rights, and an action can demand a second person (AUT-13).

A plugin supplies the inbox and policy through `core.holds`. Without a provider, an action that must be held is refused.

## Bulk actions

A bulk operation is an action plus a list of IDs or a stored condition. It returns an operation ID.

- The condition is evaluated once and the matching IDs are saved. An empty target is refused.
- Each item is done, skipped, conflict, denied or failed. `atomic` mode uses one transaction instead.
- Access, guards and versions are checked again for each item.
- Items run in chunks of 100. If a chunk fails, its items are tried one at a time.
- It can be paused, resumed and canceled.
- Import is a recognized cause. It can skip rules and notifications, but not validation, access, `onChange` or audit.

## Changing an action

An added optional input is compatible. Other changes need a new major version, such as `ticket.close@2`.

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
