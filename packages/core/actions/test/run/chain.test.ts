// Which jobs led to a job, and when no further one of a name may follow.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouteFunction } from "@unpublished/actions";
import { type ActionContext, defineAction } from "@unpublished/contracts";
import { chainOf, chainWith } from "../../src/run/chain.ts";
import { ana, appOf, codeOf, knownJob } from "../support/runner.ts";

test("a chain counts each name, and begins anew where nobody has counted yet", () => {
  assert.deepEqual(chainOf("a.b", undefined), { "a.b": 1 });
  for (const wrong of [null, "a.b", 3, [], {}, { "c.d": 2 }, { "a.b": "2" }, { "a.b": 1.5 }]) {
    assert.deepEqual(chainOf("a.b", wrong), { "a.b": 1 }, JSON.stringify(wrong));
  }
  assert.deepEqual(chainWith({ "a.b": 1 }, "a.b"), { "a.b": 2 });
  assert.deepEqual(chainWith({ "a.b": 32, "c.d": 31 }, "c.d"), { "a.b": 32, "c.d": 32 });
  assert.equal(chainWith({ "a.b": 32, "c.d": 31 }, "a.b"), undefined);
  // Names like any other, also those that every object has.
  for (const name of ["__proto__", "constructor", "toString"]) {
    const chain = chainWith(chainOf(name, undefined), name);
    assert.deepEqual(Object.entries(chain ?? {}), [[name, 2]]);
    assert.deepEqual(Object.entries(chainOf(name, chain)), [[name, 2]]);
  }
});

const next = knownJob("note.count");
const count = defineAction("note.count", {
  ...{ summary: "Count", input: {}, output: {}, risk: "low", writes: ["note"] },
  run: () => assert.fail("The function of the job runs in its place."),
});
const running = { id: "j1", token: "t1", request: "r1", startedBy: { asker: ana } };
const request = {
  ...{ workspaceId: "A", asker: ana, action: "note.count", input: {} },
};
/** Twice, because a job that starts itself once hands on the rest, which is no step. */
const starting =
  (catches = false): RouteFunction =>
  async (ctx: ActionContext) => {
    await ctx.data["note"]?.create({ title: "made" });
    try {
      ctx.later(next.definition, {});
      ctx.later(next.definition, {});
    } catch (error) {
      if (!catches) {
        throw error;
      }
    }
    return { ok: true };
  };
function desk() {
  const app = appOf({
    definitions: [count],
    jobs: [next],
    more: { byRoute: new Set(["note.count"]), run: new Map() },
  });
  app.data.running.add("j1 t1");
  return app;
}

test("(S) a job that is started by a job has the number of its request and the chain, and one of a request has none", async () => {
  const own = desk();
  await own.runner.runRoute({ ...request, cause: "job", job: running }, starting());
  await own.runner.runRoute({ ...request, cause: "request" }, starting());
  const [byJob, , byRequest] = own.data.jobs;
  assert.deepEqual([byJob?.request, byJob?.chain], ["r1", { "note.count": 2 }]);
  assert.deepEqual([byRequest?.request.length, byRequest && "chain" in byRequest], [32, false]);
});

test("(S) the 33rd of a name is refused, also if the code catches that: nothing is saved, and the report names the chain", async () => {
  for (const catches of [false, true]) {
    const { runner, data, reports } = desk();
    const job = { ...running, chain: { "note.tidy": 2, "note.count": 32 } };
    assert.equal(codeOf(await runner.runRoute({ ...request, cause: "job", job }, starting(catches))), "job.too_many");
    assert.deepEqual([data.saved, data.jobs, [...data.running]], [[], [], ["j1 t1"]]);
    assert.equal(reports.length, 1);
    assert.match(reports[0]?.known?.what ?? "", /note\.count once more.*note\.tidy 2 times, note\.count 32 times/u);
  }
});
