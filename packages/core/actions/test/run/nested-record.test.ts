// A called action that is about a record (RFC 23 rules 6 and 14, RFC 24 rule 13).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, allow, defineAction, type RuleFunction, target } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import type { MemoryOptions } from "../support/memory-data.ts";
import { appOf } from "../support/runner.ts";

const note = "0197f0c2-0000-7000-8000-0000000000a1";
const there = [{ collection: "note", id: note, title: "old", version: 3 }];
const least = { summary: "Test", output: {}, risk: "low", writes: ["note"] } as const;
const calling = (name: string, input: object) =>
  defineAction("note.outer", {
    ...{ ...least, input: {}, calls: [name] },
    run: async (ctx: ActionContext) => {
      await ctx.run(name, input);
      return {};
    },
  });
let runs = 0;
const close = defineAction("note.close", {
  ...{ ...least, input: { note: target("note") } },
  run: async () => {
    runs += 1;
    return {};
  },
});

test("(S) the right to a called action holds for its target, with the rights of the code that called", async () => {
  runs = 0;
  const asked: unknown[] = [];
  const refuseOn: MemoryOptions["refuseOn"] = (record, action) => {
    asked.push([record, action]);
    return new DataError("access.restricted", "It stays closed.");
  };
  const app = appOf({ definitions: [calling("note.close", { note }), close], there, refuseOn });
  assert.deepEqual(await app.run("note.outer", {}), {
    ...{ ok: false, code: "access.restricted", message: "It stays closed.", action: "note.close" },
  });
  const askers = [{ kind: "member", member: "ana", roles: ["writer"] }];
  assert.deepEqual(asked, [[note, { name: "note.close", askers }]]);
  assert.deepEqual([runs, app.data.saved], [0, []]);
});

test("(S) a called action whose right has a condition on the record after it is not built yet", async () => {
  runs = 0;
  const check: RuleFunction = ({ record }) => record.title.eq("closed");
  const app = appOf({
    ...{ definitions: [calling("note.close", { note }), close], there },
    ...{ roles: { "A ana": ["later"] }, later: [allow("note.outer"), allow("note.close", { check })] },
  });
  assert.partialDeepStrictEqual(await app.run("note.outer", {}), {
    ...{ code: "action.not_available", action: "note.close" },
  });
  assert.equal(runs, 0);
});

test("a called action changes a record with the version that the code gives", async () => {
  const rights = ["note.update"];
  const change = (version: number) => ({
    ...{ definitions: [calling("note.update", { id: note, title: "new", version })], there, rights },
  });
  const app = appOf(change(3));
  assert.equal((await app.run("note.outer", {})).ok, true);
  assert.deepEqual(app.data.saved[0]?.records, [{ collection: "note", id: note, title: "new", version: 4 }]);
  assert.equal(app.data.asked[0]?.part.asked, undefined); // The request did not name it.

  // Whoever asked did not name this record, so they do not hear which version it has.
  const late = appOf(change(2));
  assert.deepEqual(await late.run("note.outer", {}), {
    ...{ ok: false, code: "data.version_conflict", message: "The record changed after you read it." },
    action: "note.update",
  });
  assert.deepEqual(late.data.saved, []);
});
