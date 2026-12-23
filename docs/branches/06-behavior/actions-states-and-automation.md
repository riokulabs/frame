# Actions, states and automation

Every operation is an action, and everything automatic is built from the same actions.

## Actions

An action declares its input, output and side effects. Its permission has the action's name. REST routes, MCP tools, CLI commands and job handlers are generated from that declaration. [S-022](../../specs/S-022-define-actions.md) decides what a definition holds, [S-051](../../specs/S-051-run-an-action.md) what happens when it runs.

```ts
export const reply = defineAction("ticket.reply", {
  summary: "Add a reply to a ticket",
  input: { ticket: target("ticket"), body: text({ required: true }), internal: flag() },
  output: { message: id("message") },
  writes: ["message"],
  calls: ["ticket.wait"],
  emits: ["ticket.replied"],
  risk: ({ input }) => (input.internal ? "low" : "risky"),
  async run(ctx, input) {
    const ticket = await ctx.data.ticket.get(input.ticket, { select: ["status"] });
    const message = await ctx.data.message.create({
      ticket: input.ticket,
      body: input.body,
      internal: input.internal,
    });
    if (!input.internal && ticket.status === "open") {
      await ctx.run("ticket.wait", { id: input.ticket });
    }
    ctx.emit("ticket.replied", { ticket: input.ticket, message: message.id });
    return { message: message.id };
  },
});
```

`run` executes inside a transaction and may be retried, so it must not call external services. `ctx.emit` writes to the outbox in the same transaction.

A dry run returns the planned database changes and queued work, then rolls back. Every action has one ([S-051.5](../../specs/S-051-run-an-action.md)). It cannot predict what an outside system will do.

## States

- A state has a fixed category, such as `active` or `done` ([S-020](../../specs/S-020-read-the-schema-files.md)). A label that people can change comes later.
- Guards will decide who can make a move and when. Schema files cannot hold them yet. Each move becomes an action, such as ticket.close, so nobody writes one by hand (BEH-18).
- A state can also have effects, such as making a record live, locked or archived.
- An approval applies to one revision. A later edit cancels it.

## Timers

- A timer is a row saved with the record’s transaction.
- It moves or stops when the record changes, and rechecks the record before acting.
- A scheduled publish states whether it ships the revision chosen at the time or the latest one.

Clocks that pause, such as service targets, are expected to be a plugin built on states, timers and the transactional onChange hook, which also sees bulk work and imports. A prototype should confirm that this works without private access to the core.

## Automation

- A rule has an event, conditions and actions. The rule engine is a plugin.
- Every automated change records what caused it and how deep the chain is. The core stops chains after 5 hops. Actions that call actions are counted separately, up to 8 deep.
- Each workspace has a budget for automated work, and each run is recorded.

## Likely plugins

| Plugin                                 | Built from                                      |
| -------------------------------------- | ----------------------------------------------- |
| Automation builder                     | Events, conditions, actions and timers          |
| Service targets and business calendars | State fields, timers and history                |
| Assignment and routing                 | An atomic claim, conditions and presence        |
| Threads and comments                   | Links to any record and append-only collections |
| Notifications and templates            | Events, jobs and user preferences               |
