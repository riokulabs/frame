# RFC 5: Plugins

**Status:** Accepted on December 22, 2026. **Builds on:** FND-04, FND-08, FND-10, FND-12, FND-13, FND-15. **Needs:** [RFC 1](./0001-schema-files.md), [3](./0003-actions.md) and [4](./0004-access-rules.md).

A plugin is a finished npm package. It can add collections, fields and actions, and join in at fixed points. It never changes the core or another plugin.

_Where the csat plugin attaches: the plugin attaches at six points and changes nothing else_

```mermaid
flowchart LR
  subgraph P["csat plugin"]
    C["Collection: csat.survey"]
    M["Managed field: score"]
    A["Action: csat.survey.submit"]
    H["Inside hook: create a survey"]
    S["Subscription: send the survey"]
    N["Needs: comm.notify"]
  end
  subgraph F["Framework and app"]
    FC["The merged model, a new table"]
    FM["The ticket collection"]
    FA["REST and MCP, automatically"]
    FH["The action ticket.close"]
    FS["The event ticket.closed"]
    FN["Whichever plugin provides it"]
  end
  C -->|adds| FC
  M -->|extends| FM
  A -->|is offered by| FA
  H -->|joins| FH
  S -->|follows| FS
  N -->|calls| FN
```

## The example

`csat` sends a customer a short survey after a ticket closes, and shows the score on the ticket. It uses most kinds of extension:

```
import { definePlugin, defineAction, id, integer, text } from "@scope/sdk";

export default definePlugin({
  key: "csat",
  requires: { "comm.notify": "^1.0", "core.jobs": "^1.0" },
  runsAs: { role: "csat.system", grants: ["csat.survey.read", "csat.survey.create", "csat.survey.update", "ticket.read"] },

  hooks: [{
    id: "csat.create-survey",
    on: "ticket.close",
    at: "inside",
    async run(ctx, { target }) {
      // A ticket can be reopened and closed again, so check first.
      const known = await ctx.data["csat.survey"].findOne({ ticket: target.id });
      if (!known) await ctx.data["csat.survey"].create({ ticket: target.id });
    },
  }],

  subscribes: [{
    id: "csat.send-survey",
    event: "ticket.closed",
    delay: ({ settings }) => ({ hours: settings.delayHours }),
    async run(ctx, event) {
      const ticket = await ctx.data.ticket.get(event.data.id, { select: ["status", "requester"] });
      if (ticket.status !== "closed") return;
      await ctx.use("comm.notify").send({
        to: ticket.requester, template: "csat.invite", key: ctx.job.id,
      });
    },
  }],

  actions: [defineAction("csat.survey.submit", {
    summary: "Record a customer's answer",
    input: { survey: id("csat.survey"), score: integer({ min: 1, max: 5 }), comment: text() },
    writes: ["csat.survey", "ticket.csat_score"],
    runsAs: "csat.system",
    risk: "low",
    async run(ctx, input) {
      const survey = await ctx.data["csat.survey"].get(input.survey, { select: ["ticket"] });
      await ctx.data["csat.survey"].update(survey, {
        score: input.score, comment: input.comment, answeredAt: ctx.now,
      });
      await ctx.data.ticket.setManaged(survey.ticket, { csat_score: input.score });
    },
  })],
});
```

## The manifest

Building the plugin turns that file into plain data. Tools can read it without running any code:

```
{
  "format": 1,
  "key": "csat",
  "name": "@example/csat",
  "version": "1.2.0",
  "provides": {},
  "requires": { "comm.notify": "^1.0", "core.jobs": "^1.0" },
  "schema": ["csat.survey"],
  "extends": { "ticket": ["score"] },
  "actions": ["csat.survey.submit"],
  "hooks": [{ "on": "ticket.close", "at": "inside", "id": "csat.create-survey" }],
  "subscribes": [{ "event": "ticket.closed", "id": "csat.send-survey" }],
  "runsAs": { "role": "csat.system", "grants": ["csat.survey.read", "csat.survey.create", "csat.survey.update", "ticket.read"] },
  "settings": { "type": "object", "additionalProperties": false,
    "properties": { "delayHours": { "type": "integer", "minimum": 0, "default": 2 } } },
  "uses": { "hosts": [], "secrets": [], "rawSql": false }
}
```

## Where a plugin can join in

| Point        | When                                            | May                   | May not              |
| ------------ | ----------------------------------------------- | --------------------- | -------------------- |
| Before hook  | Before the transaction                          | Adjust input, refuse  | Write records        |
| Inside hook  | In the transaction                              | Write records, refuse | Call outside systems |
| Change hook  | When a named field changes, however it happened | Same as inside        | Same as inside       |
| Subscription | After the save, as a job                        | Anything              | Undo the change      |

**There is no after hook.** Work after the save is always a subscription, so there is one way to do it (FND-12).

## Installing

| Step       | What happens                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| 1. Add     | npm downloads the package. None of its code runs                                     |
| 2. Resolve | Find a provider for each need, and fix the order of hooks. Write `plugins.lock.json` |
| 3. Merge   | Combine its schema with yours ([RFC 1](./0001-schema-files.md))                      |
| 4. Plan    | Create one migration, shown before it runs                                           |
| 5. Apply   | Run the migration, then restart                                                      |

`csat` needs `comm.notify`. It does not care which plugin provides it. If none does:

```
error plugin.missing_capability
  csat 1.2.0 needs comm.notify ^1.0, and no enabled plugin provides it.
  Known providers: @scope/notify
  Fix: fw plugin add @scope/notify
```

## Turning off and removing

| Step                        | Code runs | Data                   |
| --------------------------- | --------- | ---------------------- |
| Off for one workspace       | Not there | Kept                   |
| Disabled in the app         | No        | Kept, hidden           |
| Purged, by explicit command | No        | Deleted by a migration |

While `csat` is disabled, `csat_score` stays in the table and is hidden from the API. Tickets still work, because an added field can never be required.

## When a plugin misbehaves

| Problem                          | What happens                                                           |
| -------------------------------- | ---------------------------------------------------------------------- |
| A hook throws                    | The action fails and nothing is saved. The error names the hook        |
| A hook is slow                   | The framework stops waiting after 250 ms, and the action fails         |
| A hook blocks the whole process  | Cannot be prevented. It is measured and reported                       |
| A subscription fails             | It is retried 10 times, then listed as failed. The ticket stays closed |
| It reads what it did not declare | Refused, with the missing manifest line                                |

Plugins are trusted code. These limits catch mistakes, not attacks.

## Rejected

- **Changing another plugin's code at run time.** It breaks at every update.
- **An install button in production.** Tables change, every server must match, and it would run new code with full access.
- **Letting plugins run their own SQL migrations.** Two histories cannot be put in order.

## Open

- Should a plugin be able to declare that its inside hook is optional, so its failure does not stop the action? The rule today is no. `csat` is a fair argument for yes: a survey fault should not stop anyone closing a ticket. One answer is to create the survey in the subscription instead, which costs a short delay.
