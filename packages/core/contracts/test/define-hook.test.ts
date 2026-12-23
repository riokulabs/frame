import assert from "node:assert/strict";
import { test } from "node:test";
import { defineHook, type HookDefinition } from "@unpublished/contracts";

test("RFC 23 rule 16: a hook is what its author wrote, with its ID, and each kind has its own call", () => {
  const run = async () => {};
  const hooks: HookDefinition[] = [
    defineHook("legal.no-reply", {
      on: "ticket.reply",
      at: "before",
      optional: true,
      async run(ctx, { input, refuse }) {
        const held = await ctx.data("legal.hold").get(`${input.ticket}`);
        // @ts-expect-error: a collection is no property, because a wrong name would then do nothing.
        ctx.data.ticket;
        // @ts-expect-error: a before hook writes nothing.
        ctx.emit("legal.hold.seen", "");
        if (held) refuse("This ticket is under legal hold.");
      },
    }),
    defineHook("csat.ask", { on: "ticket.close", at: "inside", writes: ["csat.survey"], run }),
    defineHook("app.watch", {
      on: "ticket.status",
      at: "change",
      runsAs: "watcher",
      run: async (_ctx, { id, before, after }) => assert.ok(id && before && after),
    }),
    // @ts-expect-error: what a before hook does not do, it cannot say.
    defineHook("app.a", { on: "ticket.reply", at: "before", writes: ["ticket"], run }),
    // @ts-expect-error: only a change hook has a role of its own.
    defineHook("app.b", { on: "ticket.reply", at: "inside", runsAs: "watcher", run }),
    // @ts-expect-error: there is no such place.
    defineHook("app.c", { on: "ticket.reply", at: "after", run }),
  ];
  assert.deepEqual(hooks[1], { id: "csat.ask", on: "ticket.close", at: "inside", writes: ["csat.survey"], run });
});

test("RFC 23 rule 17: nonsense throws nothing, and no getter runs", () => {
  const define = defineHook as (id: unknown, code: unknown) => object;
  for (const nonsense of [null, undefined, 5, [], () => {}]) {
    assert.doesNotThrow(() => define(nonsense, nonsense));
  }
  assert.deepEqual(define("app.a", null), { id: "app.a" });
  let runs = 0;
  const hook = define("app.a", Object.defineProperty({}, "on", { enumerable: true, get: () => (runs += 1) }));
  assert.equal(typeof Object.getOwnPropertyDescriptor(hook, "on")?.get, "function");
  assert.equal(runs, 0);
});
