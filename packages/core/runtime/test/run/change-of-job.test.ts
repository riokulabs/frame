// What becomes of a job with `writes` when its change is not saved: is it tried again, and what is said of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionAnswer, RouteFunction } from "@unpublished/actions";
import { RefusedByCode } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import { JobEnded } from "@unpublished/jobs";
import { runChangeOfJob } from "../../src/run/change-of-job.ts";

const taken = {
  workspaceId: "A",
  id: "j1",
  token: "t1",
  name: "note.count",
  input: { title: "a" },
} as unknown as TakenJob;
const asker = { kind: "member", member: "ana" } as const;

/** With what it rejects if the runner answers with this. `runs`: the code of the job began. */
async function errorOf(answer: ActionAnswer | undefined, { code = () => {}, runs = true }: Asked = {}) {
  let begun = 0;
  const running = { id: "j1", token: "t1", request: "r1", startedBy: { asker } };
  const about = { taken, running, asker, before: undefined as never, begins: () => (begun += 1) };
  const runRoute = async (_: unknown, change: RouteFunction) => {
    const own = runs ? await change({} as never, {}) : undefined;
    return answer ?? (own as ActionAnswer);
  };
  const error = await runChangeOfJob({ runRoute }, about, code).catch((thrown: unknown) => thrown);
  assert.equal(begun, runs ? 1 : 0);
  return error;
}
interface Asked {
  readonly code?: () => unknown;
  readonly runs?: boolean;
}
const failed = (code: string) => ({ ok: false, code, message: "No." }) as const;

test("what the code threw comes out as it is", async () => {
  for (const error of [
    new Error("away"),
    new RefusedByCode("Not this one."),
    new JobEnded("job.given_up", "Enough."),
  ]) {
    const code = () => {
      throw error;
    };
    assert.equal(await errorOf(undefined, { code }), error);
  }
  assert.equal(await errorOf({ ok: true, output: {}, hidden: false, repeated: false }), undefined);
});

test("(S) a refusal of the action ends the job, and what somebody else or we caused is tried again", async () => {
  const table = [
    [JobEnded, "access.denied", "data.not_found", "input.invalid", "state.not_allowed"],
    [DataError, "data.conflict", "data.version_conflict", "request.in_progress"],
    [DataError, "action.too_slow", "action.undeclared", "action.hook_failed"],
    [DataError, "system.busy", "system.outcome_unknown", "workspace.unavailable"],
  ] as const;
  for (const [kind, ...codes] of table) {
    for (const code of codes) {
      const error = await errorOf(failed(code));
      assert.ok(error instanceof kind, code);
      assert.equal(error.code, code);
    }
  }
  // None of its code ran for want of a connection, so it was no try.
  const without = await errorOf(failed("system.busy"), { runs: false });
  assert.ok(without instanceof DatabaseError && without.code === "database.busy");
  assert.ok((await errorOf(failed("access.denied"), { runs: false })) instanceof JobEnded);
});
