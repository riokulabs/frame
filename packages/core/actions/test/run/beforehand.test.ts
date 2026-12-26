// What a request asks before its action begins, in a transaction that somebody else holds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Beforehand, CallerLeft } from "@unpublished/actions";
import { defineAction, target } from "@unpublished/contracts";
import { ana, appOf } from "../support/runner.ts";

const task = "0197f0c2-0000-7000-8000-000000000001";
const look = defineAction("task.look", {
  ...{ summary: "Test", input: { task: target("task") }, output: {}, risk: "low" },
  run: async () => ({}),
});

test("whoever leaves before the action begins ends it with their reason, and nothing of it is a fault of the app", async () => {
  const reason = new Error("The caller left.");
  const left = async () => Promise.reject(new CallerLeft("gone", { cause: reason }));
  // With a hook, all three are asked before the transaction. Without one, it is looked at right before something is locked.
  const hooks = [{ owner: "app", hook: { id: "app.none", on: "task.look", at: "before", run() {} } }] as const;
  const cases = [
    ...(["principals", "missing", "end"] as const).map((step) => ({ step, more: { hooks } })),
    { step: "end", more: {} } as const,
  ];
  for (const { step, more } of cases) {
    const { unchecked, data, reports } = appOf({
      definitions: [look],
      there: [{ collection: "task", id: task }],
      more,
    });
    const before: Beforehand = {
      principals: async () => [{ kind: "member", member: "ana", roles: ["writer"] }],
      ...{ answerOf: data.answerOf, missing: data.missing, read: data.read, end: async () => {} },
      [step]: left,
    };
    const request = { workspaceId: "A", asker: ana, cause: "request", action: "task.look", input: { task } } as const;
    await assert.rejects(unchecked.runAction(request, before), (error) => error === reason, step);
    assert.deepEqual([reports, data.begun], [[], 0], step);
  }
});

test("the transaction of the first questions is over before the action begins its own", async () => {
  const { unchecked, data } = appOf({ definitions: [look], there: [{ collection: "task", id: task }] });
  const begunAtEnd: number[] = [];
  const before: Beforehand = {
    principals: async () => [{ kind: "member", member: "ana", roles: ["writer"] }],
    ...{ answerOf: data.answerOf, missing: data.missing, read: data.read },
    async end() {
      await new Promise((goOn) => setImmediate(goOn)); // The database needs a moment for it.
      begunAtEnd.push(data.begun);
    },
  };
  const request = { workspaceId: "A", asker: ana, cause: "request", action: "task.look", input: { task } } as const;
  assert.equal((await unchecked.runAction(request, before)).ok, true);
  // The second time is the look whether the caller is still there.
  assert.deepEqual([begunAtEnd, data.begun], [[0, 0], 1]);
});
