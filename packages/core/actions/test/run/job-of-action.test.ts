// The changes of a job: they are saved together with its end, or neither is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionRequest, JobLost, type RouteFunction } from "@unpublished/actions";
import { defineAction, refuse, string } from "@unpublished/contracts";
import { type AppOptions, ana, appOf, codeOf, tom } from "../support/runner.ts";

const count = defineAction("note.count", {
  ...{ summary: "Count", input: { title: string() }, output: {}, risk: "low", writes: ["note"] },
  run: () => assert.fail("The function of the job runs in its place."),
});
const job = { id: "j1", token: "t1", request: "r1", startedBy: { asker: ana } };
const request = {
  ...{ workspaceId: "A", asker: ana, cause: "job", action: "note.count", input: { title: "a" }, job },
} as const satisfies ActionRequest;
const creates: RouteFunction = async ({ data }, { title }) => {
  await data["note"]?.create({ title });
  return { ok: true };
};

function desk(options: AppOptions = {}) {
  const app = appOf({ definitions: [count], more: { byRoute: new Set(["note.count"]), run: new Map() }, ...options });
  app.data.running.add("j1 t1");
  const left = () => [app.data.saved.length, [...app.data.running]];
  return { ...app, left };
}

test("(S) a change ends its job, also after a collision, and the history has the cause job", async () => {
  const { runner, data, left } = desk({ collisions: 1 });
  assert.equal((await runner.runRoute(request, creates)).ok, true);
  assert.deepEqual([left(), data.begun], [[1, []], 2]);
  const [saved] = data.saved;
  assert.deepEqual([saved?.head.cause, saved?.head.action, saved?.head.member], ["job", "note.count", ana.member]);
  const token = { kind: "token", token: "t", member: ana.member, scope: "everything", secret: "s" } as const;
  const other = desk({ roles: { [`A ${ana.member}`]: ["writer"], "A t": ["writer"] } });
  assert.equal((await other.runner.runRoute({ ...request, asker: token }, creates)).ok, true);
  const [byToken] = other.data.saved;
  const { secret: _, ...shown } = token;
  assert.deepEqual([byToken?.head.member, byToken?.part.by], [ana.member, shown]);
  // The answer to the commit was lost, so somebody tries again.
  await assert.rejects(runner.runRoute(request, creates), JobLost);
  assert.deepEqual(left(), [1, []]);
});

test("(S) nothing is saved for a job that another process has, and none of its code runs", async () => {
  const { runner, reports, left } = desk();
  let hasRun = false;
  const notice: RouteFunction = async () => {
    hasRun = true;
    return { ok: true };
  };
  await assert.rejects(runner.runRoute({ ...request, job: { ...job, token: "t0" } }, notice), JobLost);
  assert.deepEqual([left(), hasRun, reports], [[0, ["j1 t1"]], false, []]);
});

test("(S) a job goes on if its change is not saved: it was refused, it threw, or saving failed", async () => {
  const thrown = async () => {
    throw new Error("no");
  };
  const refused = async () => refuse("Not this one.");
  const after =
    (then: () => Promise<never>): RouteFunction =>
    async (ctx, input) => {
      await creates(ctx, input);
      return then();
    };
  const broken = Object.assign(new Error("away"), { code: "database.unavailable" });
  const onSave = () => {
    throw broken;
  };
  const undeclared = async (ctx: Parameters<RouteFunction>[0]) => ctx.data["task"]?.create({});
  // Whoever catches the error and goes on saves nothing either.
  const caught: RouteFunction = async (ctx, input) => {
    await creates(ctx, input);
    await undeclared(ctx)?.catch(() => {});
    return { ok: true };
  };
  const table: readonly [run: RouteFunction, code: string][] = [
    [after(thrown), "action.failed"],
    [after(refused), "action.refused"],
    [async (ctx) => (await undeclared(ctx)) as never, "action.undeclared"],
    [caught, "action.undeclared"],
  ];
  for (const [run, code] of table) {
    const { runner, left } = desk();
    assert.equal(codeOf(await runner.runRoute(request, run)), code);
    assert.deepEqual(left(), [0, ["j1 t1"]], code);
  }
  const { runner } = desk({ onSave });
  assert.equal(codeOf(await runner.runRoute(request, creates)), "workspace.unavailable");
  const without = desk();
  assert.equal(codeOf(await without.runner.runRoute({ ...request, asker: tom }, creates)), "access.denied");
  assert.deepEqual(without.left(), [0, ["j1 t1"]]);
});
