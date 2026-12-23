# RFC 3: Actions and the request path

**Status:** Accepted on December 22, 2026, except managed fields, which need a test. **Builds on:** BEH-01, BEH-06, DAT-07, DAT-19, UCS-02. **Needs:** [RFC 1](./0001-schema-files.md) and [2](./0002-database-tables.md).

Every change is an action. An action checks, runs and saves completely, or changes nothing.

## Three ways to get an action

| Source             | Example                                           | You write                         |
| ------------------ | ------------------------------------------------- | --------------------------------- |
| A collection       | `ticket.create`, `ticket.update`, `ticket.delete` | Nothing                           |
| A state transition | ticket.close                                      | The transition in the schema file |
| Your own code      | ticket.reply                                      | A file in `actions/`              |

This is `actions/reply.ts`:

```
import { defineAction, target, text, flag } from "@scope/sdk";

export const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket and send it to the customer",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  writes: ["message", "ticket.status"],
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

`writes`, `emits` and `risk` are promises. The framework refuses a write or an event that the action did not declare.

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

| Step        | What happens                                                       | If it fails                     |
| ----------- | ------------------------------------------------------------------ | ------------------------------- |
| 1. Resolve  | Find the workspace, person and action                              | 404                             |
| 2. Admit    | Check limits and general permission                                | 429, 403                        |
| 3. Validate | Check the input. Unknown fields are refused                        | 422                             |
| 4. Prepare  | Before hooks run. They may adjust or refuse                        | 409                             |
| 5. Decide   | Run now, or hold for approval                                      | held                            |
| 6. Open     | Begin the transaction and save the repeat key                      | 409, 422                        |
| 7. Load     | Lock the record, with access rules in the query. Check its version | 404, 409, 412                   |
| 8. Allocate | Reserve scarce things. Tickets do not use it                       | 409                             |
| 9. Run      | Write records, then inside hooks, then change hooks                | Roll back                       |
| 10. Commit  | Save history and events with the data                              | Repeat up to 3 times            |
| 11. Reply   | Return the result                                                  | The client repeats with its key |

Reads use steps 1 to 3 and one query with access rules inside it.

## Versions

A ticket form is open while someone else adds a tag. A single version number would refuse the save for no good reason, so each record has two:

- `version` rises on every change. HTTP uses it.
- `edit_version` moves only when a value is replaced, such as the subject. Adding a tag does not move it.

A client that replaces values must send one of them. With neither, the reply is 428.

## Rules this RFC adds

**An action's permission covers what it declares.** `ticket.reply` creates a message. A person with `ticket.reply` does not also need `message.create`, because the action lists `message` in `writes`. This is BEH-19. An action that needs more than this declares `runsAs` with a named system role.

**A nested action is checked on its own.** `ticket.reply` calls `ticket.wait`, so the role needs both. Our first draft of the role forgot this, and every public reply to an open ticket would have failed. The build warns when a role can run an action but not one that it calls.

**Managed fields stand apart.** A customer rates a closed ticket. The score belongs on the ticket, but there are three obstacles: the customer may not edit tickets, a closed ticket is locked, and the change would break a form that someone has open. A managed field is meant to solve all three (DAT-46):

|                                    | Normal field           | Managed field          |
| ---------------------------------- | ---------------------- | ---------------------- |
| Who may write                      | Anyone with permission | Only code of the owner |
| Written while the record is locked | No                     | Yes                    |
| Raises `version`                   | Yes                    | Yes                    |
| Raises `edit_version`              | Yes                    | No                     |
| Appears in history                 | Yes                    | Yes                    |

**A refusal needs one code.** A hook that says no returns 409 with `action.refused`, the hook's ID and its message. This is CON-16.

## Rejected

- **Keeping the score only on the survey.** This works with no new rule, and the plan does the same for clocks. But nobody could filter or sort tickets by score without a join. It is the fallback if managed fields fail in the prototype.
- **Writing records directly from an edge.** Rules would then differ between REST and MCP.
- **Saving first and running hooks later for everything.** A plugin could no longer stop a bad change.
- **Partial success inside one action.** Callers could save half a plan.

## Open

- Should `writes` list fields, as in `ticket.status`, or only collections? Fields are safer but more work to keep right.
