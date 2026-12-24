// The types of an edge (RFC 36, "Tables and types"). The compiler is what tests them.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ActionAnswer,
  definePlugin,
  type EdgeAnswer,
  type EdgeContext,
  type EdgeRequest,
  type Failure,
} from "@unpublished/contracts";

/** The example of the RFC, with the key that every plugin has. */
const ping = definePlugin({
  key: "ping",
  async answer(ctx, request) {
    if (request.method !== "POST" || request.path.length > 0) {
      return ctx.failed({ code: "request.unknown_address" });
    }
    const answer = await ctx.run("ticket.create", await request.json(), request.headers["idempotency-key"]);
    return answer.ok ? { status: 201, body: JSON.stringify(answer.output) } : ctx.failed(answer);
  },
});

test("the example of RFC 36 answers with what the action gave, or with its failure", async () => {
  const asked: unknown[] = [];
  const failedWith = (failure: Failure): EdgeAnswer => ({ status: 400, body: failure.code });
  const answerTo = (given: ActionAnswer, request: Partial<EdgeRequest>) => {
    const run: EdgeContext["run"] = async (...call) => {
      asked.push(call);
      return given;
    };
    const ctx = { run, failed: failedWith } as Partial<EdgeContext> as EdgeContext;
    const whole = {
      method: "POST",
      path: [],
      headers: { "idempotency-key": "k1" },
      json: async () => ({ title: "x" }),
    };
    return ping.answer?.(ctx, { ...whole, ...request } as Partial<EdgeRequest> as EdgeRequest);
  };
  const made: ActionAnswer = { ok: true, output: { id: "1" }, hidden: false, repeated: false };
  assert.deepEqual(await answerTo(made, {}), { status: 201, body: '{"id":"1"}' });
  assert.deepEqual(asked, [["ticket.create", { title: "x" }, "k1"]]);
  const refused: ActionAnswer = { ok: false, code: "access.denied", message: "You may not do this." };
  assert.deepEqual(await answerTo(refused, {}), { status: 400, body: "access.denied" });
  assert.deepEqual(await answerTo(made, { method: "GET" }), { status: 400, body: "request.unknown_address" });
  assert.equal(asked.length, 2);
});

test("an edge can name neither who asks nor what is not built yet", () => {
  definePlugin({
    key: "curious",
    async answer(ctx, request) {
      // @ts-expect-error: who asks is not in it.
      ctx.asker;
      // @ts-expect-error: neither is the workspace.
      ctx.workspaceId;
      // @ts-expect-error: a dry run comes later.
      ctx.dryRun;
      // @ts-expect-error: it finds for whoever asks, and for nobody else.
      ctx.find({ from: "ticket" }, { asker: "ana" });
      // @ts-expect-error: totals come later.
      ctx.totals;
      // @ts-expect-error: a request cannot be changed.
      request.method = "GET";
      // @ts-expect-error: a header may be absent.
      request.headers.accept.length;
      return { status: 204 };
    },
  });
  // @ts-expect-error: an answer has a status.
  definePlugin({ key: "silent", answer: async () => ({}) });
});
