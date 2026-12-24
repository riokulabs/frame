// (S) A field that a plugin added is closed until a role names it, through `actions` and `access` together, with the
// records in memory (RFC 49 rule 16).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { makeCatalog, makeRunner } from "@unpublished/actions";
import type { Model } from "@unpublished/schema";
import { allow, defineRole } from "@unpublished/sdk";
import { findIn } from "./support/help-desk/find.ts";
import type { Kept } from "./support/help-desk/help-desk.ts";
import { storeInMemory } from "./support/help-desk/store.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, ana, noted] = [uuid("aa"), uuid("a1"), uuid("1")];
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    {
      ...{ owner: "app", id: "col_note", name: "note", plural: "notes", scope: "workspace", mode: "normal" },
      ...{ extendable: true, indexes: [], pointedAtBy: [] },
      fields: [
        { owner: "app", id: "fld_title", name: "title", type: "string", max: 20, required: false, unique: false },
        { owner: "csat", id: "fld_skip", name: "csat_skip", type: "boolean", required: false },
      ],
    },
  ],
};
const all = ["title", "csat_skip"];
const [read, create, update] = ["note.read", "note.create", "note.update"] as const;
const roles = {
  before: [allow(read), allow(create), allow(update)],
  named: [read, create, update].map((right) => allow(right, { fields: all })),
};

/** One note is there, with a value in the field of the plugin. */
function deskOf(role: keyof typeof roles) {
  const made = makeCatalog(model, []);
  assert.ok(made.ok, JSON.stringify(made));
  const { actions } = made;
  const rules = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [{ file: "access/agent.ts", name: "agent", value: defineRole("agent", { grants: roles[role] }) }],
  });
  assert.ok(rules.ok, JSON.stringify(rules));
  const { access } = rules;
  const reader: Principal = { kind: "member", member: ana, roles: ["agent"] };
  const kept: Kept[] = [{ collection: "note", id: noted, version: 1, title: "a", csat_skip: true }];
  const outcome = makeRunner({
    ...{ actions, model, access, run: new Map(), hooks: [], plugins: [], principalsOf: async () => [reader] },
    data: storeInMemory({ model, ruleOf: access.ruleOf }, kept),
    contextOf: () => ({}) as never,
    report: ({ error }) => assert.fail(String(error)),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const change = (values: object) =>
    outcome.runner.runAction({
      ...{ workspaceId: acme, asker: { kind: "member", member: ana }, cause: "request", action: update },
      ...{ input: { id: noted, version: 1, ...values } },
    });
  const { ruleOf, everywhere } = access;
  return { change, kept, find: () => findIn({ model, ruleOf, everywhere, kept, reader }, { from: "note" }).records };
}

test("(S) before a role names it, the field is left out with its name, and nobody can give it", async () => {
  const { change, find, kept } = deskOf("before");
  const before = structuredClone(kept);
  assert.deepEqual(find(), [{ id: noted, version: 1, title: "a", restricted: ["csat_skip"] }]);
  // Also with the value that it has: the answer would tell it otherwise.
  for (const value of [true, false, null]) {
    assert.partialDeepStrictEqual(await change({ csat_skip: value }), {
      ...{ ok: false, code: "access.field_denied", fields: ["csat_skip"] },
    });
  }
  assert.deepEqual(kept, before);
  assert.partialDeepStrictEqual(await change({ title: "b" }), { ok: true });
});

test("a role that names the field reads and changes it like any other", async () => {
  const { change, find } = deskOf("named");
  assert.deepEqual(find(), [{ id: noted, version: 1, title: "a", csat_skip: true }]);
  assert.partialDeepStrictEqual(await change({ csat_skip: false }), { ok: true });
  assert.deepEqual(find(), [{ id: noted, version: 2, title: "a", csat_skip: false }]);
});
