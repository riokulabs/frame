# RFC 5: Plugins

**Status:** Accepted on December 22, 2026. Fields that a plugin adds to another collection stand in its table, 20 at most unless the app says more ([ADR 4](../decisions/adr/0004-added-fields-are-columns-with-a-limit.md)). **Builds on:** FND-04, FND-08, FND-10, FND-12, FND-13, FND-15. **Needs:** [RFC 1](./0001-schema-files.md), [3](./0003-actions.md) and [4](./0004-access-rules.md).

A plugin is a finished npm package. It can add collections, fields and actions, and join in at fixed points. It never changes the core or another plugin.

This RFC shows the whole. The exact rules stand elsewhere, and count where they differ: capabilities in [RFC 8](./0008-capabilities-and-the-resolver.md), the manifest and loading in [RFC 9](./0009-loading-an-app.md), settings in [RFC 10](./0010-settings-and-secrets.md), schema files in RFC 13 and actions in RFC 14.

_Where the csat plugin attaches: the plugin attaches at six points and changes nothing else_

```mermaid
flowchart LR
  subgraph P["csat plugin"]
    C["Collection: csat.survey"]
    M["Added field: skip"]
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

`csat` sends a customer a short survey after a ticket closes, and keeps the score. It uses most kinds of extension:

```
import { defineAction, defineHook, definePlugin, id, integer, text } from "@scope/sdk";
import type {} from "@example/contract-notify"; // the types of comm.notify

const createSurvey = defineHook("csat.create-survey", {
  on: "ticket.close",
  at: "inside",
  async run(ctx, { target }) {
    const ticket = await ctx.data.ticket.get(target.id, { select: ["csat_skip"] });
    if (ticket.csat_skip) return;
    // A ticket can be reopened and closed again, so check first.
    const known = await ctx.data["csat.survey"].exists({ ticket: target.id });
    if (!known) await ctx.data["csat.survey"].create({ ticket: target.id });
  },
});

const submit = defineAction("csat.survey.submit", {
  summary: "Record a customer's answer",
  input: { survey: id("csat.survey"), score: integer({ min: 1, max: 5 }), comment: text() },
  output: {},
  writes: ["csat.survey"],
  runsAs: "csat.system",
  risk: "low",
  async run(ctx, input) {
    await ctx.data["csat.survey"].update(input.survey, {
      score: input.score, comment: input.comment, answeredAt: ctx.now,
    });
    return {};
  },
});

export default definePlugin({
  key: "csat",
  requires: { "comm.notify": "^1.0" },
  runsAs: { role: "csat.system", grants: ["csat.survey.read", "csat.survey.create", "csat.survey.update", "ticket.read"] },
  contributes: [createSurvey, submit],

  subscribes: [{
    id: "csat.send-survey",
    event: "ticket.closed",
    delay: ({ settings }) => ({ hours: settings.delayHours }),
    async run(ctx, event) {
      const ticket = await ctx.data.ticket.get(event.record, { select: ["status", "requester"] });
      if (ticket.status !== "closed") return;
      await ctx.use("comm.notify").send({
        to: ticket.requester, template: "csat.invite", key: ctx.job.id,
      });
    },
  }],
});
```

A plugin that provides a capability names it under `provides` and brings its code under `services` ([RFC 8](./0008-capabilities-and-the-resolver.md)).

The action writes only what belongs to `csat`. To write a collection of the app, a plugin needs the yes of the app (S-022).

## The manifest

Building the plugin turns that file into plain data, `plugin.manifest.json`. Tools can read it without running any code:

```
{
  "format": 1,
  "key": "csat",
  "module": "./dist/index.js",
  "provides": {},
  "requires": { "comm.notify": "^1.0" },
  "schema": ["csat.survey"],
  "extends": { "ticket": ["skip"] },
  "actions": ["csat.survey.submit"],
  "hooks": [{ "on": "ticket.close", "at": "inside", "id": "csat.create-survey" }],
  "subscribes": [{ "event": "ticket.closed", "id": "csat.send-survey" }],
  "runsAs": { "role": "csat.system", "grants": ["csat.survey.read", "csat.survey.create", "csat.survey.update", "ticket.read"] },
  "settings": { "type": "object", "additionalProperties": false,
    "properties": { "delayHours": { "type": "integer", "minimum": 0, "default": 2 } } },
  "uses": { "hosts": [], "secrets": [], "rawSql": false }
}
```

The name and version stand in `package.json`. `extends`, `hooks`, `subscribes`, `runsAs` and `uses` are refused until they are built, so that nobody relies on a promise that nothing keeps.

## Where a plugin can join in

| Point        | When                                            | May                   | May not              |
| ------------ | ----------------------------------------------- | --------------------- | -------------------- |
| Before hook  | Before the transaction                          | Adjust input, refuse  | Write records        |
| Inside hook  | In the transaction                              | Write records, refuse | Call outside systems |
| Change hook  | When a named field changes, however it happened | Same as inside        | Same as inside       |
| Subscription | After the save, as a job                        | Anything              | Undo the change      |

**There is no after hook.** Work after the save is always a subscription, so there is one way to do it (FND-12).

## Installing

| Step       | What happens                                                                               |
| ---------- | ------------------------------------------------------------------------------------------ |
| 1. Add     | npm downloads the package. None of its code runs                                           |
| 2. Resolve | Find a provider for each need. Later also: fix the order of hooks, and write the lock file |
| 3. Merge   | Combine its schema with yours ([RFC 1](./0001-schema-files.md))                            |
| 4. Plan    | Create one migration, shown before it runs                                                 |
| 5. Apply   | Run the migration, then restart                                                            |

`csat` needs `comm.notify`. It does not care which plugin provides it. If none does:

```
error plugin.missing_capability
  comm.notify has no provider.
  Needed by: @example/csat ^1.0
  Where: @example/csat: requires["comm.notify"]
  Fix: enable a plugin that provides comm.notify, or disable those that need it: @example/csat.
```

## Turning off and removing

| Step                        | Code runs | Data                   |
| --------------------------- | --------- | ---------------------- |
| Off for one workspace       | Not there | Kept                   |
| Disabled in the app         | No        | Kept, hidden           |
| Purged, by explicit command | No        | Deleted by a migration |

While `csat` is disabled, `csat_skip` stays in the table and is hidden from the API. Tickets still work, because an added field can never be required.

## When a plugin misbehaves

| Problem                          | What happens                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A hook throws                    | The action fails and nothing is saved. The error names the hook                                                   |
| A hook is slow                   | The framework stops waiting, and the action fails: after 250 ms inside the transaction, after 2 seconds before it |
| A hook blocks the whole process  | Cannot be prevented. It is measured and reported                                                                  |
| A subscription fails             | It is retried 10 times, then listed as failed. The ticket stays closed                                            |
| It reads what it did not declare | Refused, with the missing manifest line                                                                           |

Plugins are trusted code. These limits catch mistakes, not attacks.

## Rejected

- **Changing another plugin's code at run time.** It breaks at every update.
- **An install button in production.** Tables change, every server must match, and it would run new code with full access.
- **Letting plugins run their own SQL migrations.** Two histories cannot be put in order.

## Open

- Should a plugin be able to declare that its inside hook is optional, so its failure does not stop the action? The rule today is no. `csat` is a fair argument for yes: a survey fault should not stop anyone closing a ticket. One answer is to create the survey in the subscription instead, which costs a short delay.

## Changes

- 2026-12-22: the score stays in `csat.survey`, because the test of managed fields failed (DAT-46, ADR 3). The added field is now `skip`.
- 2026-12-22: the example resolves and has the types it uses: `core.jobs` is gone, since what the core supplies is no capability to ask for, and the contract is imported.
- 2026-12-22: the manifest has the form of RFC 9, and says which of its parts are still refused. The error has the form of RFC 8.
- 2026-12-25, by RFC 59: actions and hooks stand in one list, `contributes`. The example has the form of `data` of today.
