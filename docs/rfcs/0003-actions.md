# RFC 3: Actions and the request path

**Status:** Accepted on December 22, 2026, except step 8, which needs a test (UCS-02). **Builds on:** BEH-01, BEH-06, DAT-07, DAT-19, UCS-02. **Needs:** [RFC 1](./0001-schema-files.md) and [2](./0002-database-tables.md).

Every change is an action. An action checks, runs and saves completely, or changes nothing. How an action is defined and its input checked stands in RFC 14. Where that differs from this page, it counts.

## Three ways to get an action

| Source             | Example                                           | You write                         |
| ------------------ | ------------------------------------------------- | --------------------------------- |
| A collection       | `ticket.create`, `ticket.update`, `ticket.delete` | Nothing                           |
| A state transition | ticket.close                                      | The transition in the schema file |
| Your own code      | ticket.reply                                      | A file in `actions/`              |

This is `actions/reply.ts`. **It does not run yet:** the files in `actions/` are not read, and `ctx.data`, `ctx.run` and `ctx.emit` come when actions run ([RFC 23](./0023-running-an-action.md)).

```
import { defineAction, flag, id, target, text } from "@scope/sdk";

export const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket and send it to the customer",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message") },
  writes: ["message"],
  calls: ["ticket.wait"],
  emits: ["ticket.replied"],
  risk: ({ input }) => (input.internal ? "low" : "risky"),

  async run(ctx, input) {
    const ticket = await ctx.data.ticket.get(input.ticket, { select: ["status"] });
    const message = await ctx.data.message.create({
      ticket: input.ticket, body: input.body, internal: input.internal,
    });
    if (!input.internal && ticket.status === "open") {
      await ctx.run("ticket.wait", { id: input.ticket });
    }
    ctx.emit("ticket.replied", { ticket: input.ticket, message: message.id, internal: input.internal });
    return { message: message.id };
  },
});
```

`output`, `writes`, `calls`, `emits` and `risk` are promises. The framework refuses a write, a call or an event that the action did not declare. `writes` names only what the action writes itself. The status of the ticket is not in it: a state changes only through its transition, here `ticket.wait`.

## The path

The step names are those of the page "Action pipeline and composition".

_The path of one action: slow work happens before the transaction, and outside work after it_

```mermaid
flowchart LR
  subgraph B["Before the transaction"]
    direction TB
    S1["1. Resolve: who and where"] --> S2["2. Admit: limits, permission"] --> S3["3. Validate: check the input"] --> S4["4. Prepare: before hooks"] --> S5["5. Decide: run or hold"]
  end
  subgraph T["One transaction: all of it is saved, or none"]
    direction TB
    S6["6. Open: save repeat key"] --> S7["7. Load: lock and check"] --> S8["8. Allocate: scarce things"] --> S9["9. Run: write, then hooks"] --> S10["10. Commit: history, outbox"]
  end
  S5 --> S6
  S10 --> S11["11. Reply"]
  S10 --> J["Jobs and events"]
```

| Step        | What happens                                                                   | If it fails                     |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------- |
| 1. Resolve  | Find the workspace, person and action                                          | 404                             |
| 2. Admit    | Check limits and general permission                                            | 429, 403                        |
| 3. Validate | Check the input. Unknown fields are refused                                    | 422                             |
| 4. Prepare  | Before hooks run. They may adjust or refuse                                    | 409                             |
| 5. Decide   | Run now, or hold for approval                                                  | held                            |
| 6. Open     | Begin the transaction and save the repeat key                                  | 409, 422                        |
| 7. Load     | Lock the record, with access rules in the query. Check its version             | 404, 409, 412                   |
| 8. Allocate | Reserve scarce things. Nobody builds it before its test. Tickets do not use it | 409                             |
| 9. Run      | Write records, then inside hooks, then change hooks                            | Roll back                       |
| 10. Commit  | Save history and events with the data                                          | Repeat up to 3 times            |
| 11. Reply   | Return the result                                                              | The client repeats with its key |

Reads use steps 1 to 3 and one query with access rules inside it.

## Versions

A ticket form is open while someone else adds a tag. A single version number would refuse the save for no good reason, so each record has two:

- `version` rises on every change. HTTP uses it.
- `edit_version` moves only when a value is replaced, such as the subject. Adding a tag does not move it. The update sets it before `version`, because the two databases differ in which value a later assignment sees.

A client that replaces values must send one of them. With neither, the reply is 428.

## Rules this RFC adds

**An action's permission has the action's name, and covers what it declares.** `ticket.reply` creates a message. A person with `ticket.reply` does not also need `message.create`, because the action lists `message` in `writes`. This is BEH-19. An action that needs more than this declares `runsAs` with a named system role.

**A nested action is checked on its own.** `ticket.reply` calls `ticket.wait`, so the role needs both. Our first draft of the role forgot this, and every public reply to an open ticket would have failed. The build warns when a role can run an action but not one that it calls.

**What a plugin keeps about a record stays with the plugin.** A customer rates a closed ticket. On the ticket, the score would meet three obstacles: the customer may not edit tickets, a closed ticket is locked, and the change would break a form that someone has open. So the score stands in `csat.survey`, which points to the ticket (DAT-46, ADR 3). It is not reserved for the plugin: whoever has the right `csat.survey.update` can change it. A list of tickets that shows or sorts by the score needs a join.

**Lock first, then insert.** An action that changes a record and also adds one that points to it locks the first record before it adds the second. The other way round, two such actions wait for each other: on PostgreSQL 16, 23 of 40 were refused after 3 repeats.

**A refusal needs one code.** A hook that says no returns 409 with `action.refused`, the hook's ID and its message. This is CON-16.

## Rejected

- **Managed fields:** a field on the ticket that only the plugin may write, even on a locked ticket, and that leaves `edit_version` alone. Tested on both databases. Nothing was lost, but an edit that names `version`, as `If-Match` does, was refused because of such writes: 1,580 times on PostgreSQL and 987 times on MariaDB.
- **Writing records directly from an edge.** Rules would then differ between REST and MCP.
- **Saving first and running hooks later for everything.** A plugin could no longer stop a bad change.
- **Partial success inside one action.** Callers could save half a plan.

## Open

- Nothing. `writes` may name a collection or one of its fields (S-022).

## Changes

- 2026-12-22: managed fields are gone, because their test failed (DAT-46, ADR 3). The rule on locking comes from the same test.
- 2026-12-22: the example has `output` and `calls`, and no longer lists a state under `writes` (S-022).
- 2026-12-22: step 8 is marked as waiting for a test.
