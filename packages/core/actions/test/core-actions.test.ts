// The actions of the framework, and that no code of an app or a plugin takes part in them (RFC 38 rule 11, RFC 39
// rule 13).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import { orderHooks } from "../src/run/hook-order.ts";
import type { GivenHook } from "../src/run/read-hook.ts";
import { model, modelOf } from "./fixtures/helpdesk-model.ts";
import { goodCatalog, least } from "./support/good-catalog.ts";
import { ana, appOf, tom } from "./support/runner.ts";

const both = ["core.role.give", "core.role.take"];
const all = [...both, "core.token.create", "core.token.replace", "core.token.stop", "core.member.update"];
const always = { required: true, nullable: false, notEmpty: false };
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {}, calls: [], emits: [] };
const ofRole = {
  ...{ owner: "core", source: "code", version: 1 },
  input: {
    member: { type: "id", settings: { collection: "core.member" }, ...always },
    role: { type: "string", settings: { max: 40 }, required: true, nullable: false, notEmpty: true },
  },
  output: { changed: { type: "boolean", settings: {}, ...always } },
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing, risk: "low" },
};

/** RFC 50 rule 10: in the form of the one for a collection. */
const updateMember = {
  ...{ name: "core.member.update", owner: "core", source: "collection", version: 1 },
  summary: "Change a record of core.member",
  input: {
    id: { type: "id", settings: { collection: "core.member", target: true }, ...always },
    name: { type: "string", settings: { max: 512 }, required: false, nullable: true, notEmpty: false },
  },
  output: {
    id: { type: "id", settings: { collection: "core.member" }, ...always },
    version: { type: "integer", settings: {}, ...always },
  },
  ...{ target: "id", takesVersion: true, systemWorkspaceOnly: false, ...nothing, risk: "low" },
  ...{ writes: ["core.member.name"], changes: ["core.member.name"], permissions: ["core.member.update"] },
};

const byApp = (...changes: object[]): Author => ({
  owner: "app",
  definitions: changes.map((change) => ({ ...least, ...change })),
});
const byPlugin = (owner: string, ...changes: object[]): Author => ({
  ...byApp(...changes),
  ...{ owner, package: `@example/${owner}` },
});
const problemsIn = (...authors: Author[]) => {
  const outcome = makeCatalog(model, authors);
  return outcome.ok ? [] : outcome.problems;
};

const scope = { type: "enum", settings: { options: ["everything", "read"] }, ...always };
const madeToken = {
  id: { type: "id", settings: {}, ...always },
  version: { type: "integer", settings: {}, ...always },
  scope,
  secret: { type: "string", settings: { max: 111 }, ...always },
  endsAt: { type: "datetime", settings: {}, ...always },
};
const makeToken = {
  ...{ name: "core.token.create", owner: "core", source: "code", version: 1, summary: "Make a token for yourself" },
  input: {
    name: { type: "string", settings: { max: 80 }, required: true, nullable: false, notEmpty: true },
    scope,
    days: {
      type: "integer",
      settings: { min: 1, max: 365, default: 90 },
      required: false,
      nullable: false,
      notEmpty: false,
    },
  },
  output: madeToken,
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing, risk: "low", permissions: ["core.token.create"] },
};

const token = { type: "id", settings: {}, ...always };
const oldDays = { type: "integer", settings: { min: 0, max: 7, default: 7 }, ...always, required: false };
const replaceToken = {
  ...{ name: "core.token.replace", owner: "core", source: "code", version: 1, summary: "Give your token a new secret" },
  input: { token, oldDays },
  output: { ...madeToken, oldEndsAt: { type: "datetime", settings: {}, ...always } },
  ...{ takesVersion: true, systemWorkspaceOnly: false, ...nothing, risk: "low", permissions: [] },
};
const stopToken = {
  ...{ name: "core.token.stop", owner: "core", source: "code", version: 1, summary: "Stop a token for good" },
  ...{ input: { token }, output: {}, takesVersion: false, systemWorkspaceOnly: false, ...nothing },
  ...{ risk: "low", permissions: ["core.token.stop"] },
};

test("RFC 38 rule 11, RFC 39 rule 13: each app has the actions of the framework, also one without a collection", () => {
  assert.deepEqual(goodCatalog(modelOf([])), [
    updateMember,
    { ...ofRole, name: "core.role.give", summary: "Give a role to a member", permissions: ["core.role.give"] },
    { ...ofRole, name: "core.role.take", summary: "Take a role from a member", permissions: ["core.role.take"] },
    ...[makeToken, replaceToken, stopToken],
  ]);
});

test("RFC 39 rules 12 and 13: what a new token takes, and 90 days when none are given", () => {
  const made = makeCatalog(modelOf([]), []);
  assert.ok(made.ok);
  const { checkInput } = made.actions;
  const good = { name: "shop", scope: "read", days: 30 };
  const check = (change: object) => checkInput("core.token.create", { ...good, ...change });
  for (const change of [{ days: 1 }, { days: 365 }, { name: "x" }, { name: "x".repeat(80) }, { scope: "everything" }]) {
    assert.deepEqual(check(change), { ok: true, values: { ...good, ...change } });
  }
  assert.deepEqual(checkInput("core.token.create", { name: "shop", scope: "read" }), {
    ...{ ok: true, values: { name: "shop", scope: "read", days: 90 } },
  });
  const wrong = [
    ...[0, 366, 1.5, "90", null].map((days) => ({ days })),
    ...["", "x".repeat(81), undefined].map((name) => ({ name })),
    ...["write", undefined].map((given) => ({ scope: given })),
    { member: "0197f0c2-0000-7000-8000-0000000000a1" },
  ];
  for (const change of wrong) {
    const outcome = check(change);
    assert.ok(!outcome.ok, JSON.stringify(change));
    const fields = "faults" in outcome ? outcome.faults.map(({ field }) => field) : [];
    assert.deepEqual([outcome.code, fields], ["input.invalid", Object.keys(change)]);
  }
});

test("RFC 38 rule 11: no action calls one of them, and none is named as what could be meant", () => {
  // Each may call the action of the other one.
  const known = (ofCsat: string, ofTicket: string) =>
    `write one of these: csat.survey.create, csat.survey.delete, csat.survey.restore, ${ofCsat}csat.survey.update, ` +
    "customer.create, customer.delete, customer.restore, customer.update, message.create, ticket.close, " +
    `ticket.create, ticket.delete, ticket.reopen, ticket.restore, ${ofTicket}ticket.update, ticket.wait.`;
  const says = (name: string, call: string) => `${name} says that it calls ${call}, which does not exist.`;
  assert.deepEqual(
    problemsIn(byApp({ calls: all }), byPlugin("csat", { name: "csat.survey.test", calls: all })).map(
      ({ code, message, fix }) => [code, message, fix],
    ),
    [
      ...all.map((call) => ["action.unknown_call", says("ticket.test", call), known("csat.survey.test, ", "")]),
      ...all.map((call) => ["action.unknown_call", says("csat.survey.test", call), known("", "ticket.test, ")]),
    ],
  );
});

test("RFC 14 rule 4: nobody else defines an action of the framework, also none that is not there", () => {
  const names = [...all, "core.role.drop", "core.member.create", "core.member.delete"].map((name) => ({ name }));
  const wrong = (author: Author) => problemsIn(author).map(({ code, actions }) => [code, ...actions]);
  const refused = names.map(({ name }) => ["action.wrong_owner", name]);
  for (const author of [byApp(...names), byPlugin("csat", ...names), byPlugin("core", ...names)]) {
    assert.deepEqual(wrong(author), refused, author.owner);
  }
});

test("RFC 23 rule 17: a hook on one of them, or that calls one, is refused, also an optional one", () => {
  const made = makeCatalog(model, []);
  assert.ok(made.ok);
  const wrong = (hooks: readonly GivenHook[]) => {
    const outcome = orderHooks({ model, actions: made.actions, plugins: ["csat"], hooks });
    return outcome.ok ? [] : outcome.problems.map(({ code, message, fix }) => [code, message, fix]);
  };
  const run = async () => {};
  const ofHooks = [...both, "core.member.update"];
  for (const owner of ["app", "csat"]) {
    const given = (hook: object): GivenHook => ({ owner, hook: { run, ...hook }, mayWrite: ["ticket", "core.member"] });
    const on = ofHooks.flatMap((name) => [
      given({ id: `${owner}.a-${name.slice(12)}`, on: name, at: "before", optional: true }),
      given({ id: `${owner}.b-${name.slice(12)}`, on: name, at: "inside" }),
    ]);
    const says = (name: string) => [
      "action.invalid_hook",
      `on is ${name}, and no hook takes part in an action of the framework.`,
      "take the hook out.",
    ];
    assert.deepEqual(
      wrong(on),
      ofHooks.flatMap((name) => [says(name), says(name)]),
    );
  }
  const calling = wrong([
    { owner: "csat", hook: { id: "csat.c", on: "ticket.create", at: "inside", calls: ofHooks, run } },
  ]);
  assert.deepEqual(
    calling.map(([code, message]) => [code, message]),
    ofHooks.map((name) => ["action.invalid_hook", `The hook says that it calls ${name}, which does not exist.`]),
  );
  const twice = { id: "csat.d", on: "core.role.give", at: "inside", calls: ["core.role.give"], run };
  assert.deepEqual(
    wrong([{ owner: "csat", hook: twice }]).map(([, message]) => message),
    [
      "on is core.role.give, and no hook takes part in an action of the framework.",
      "The hook says that it calls core.role.give, which does not exist.",
    ],
  );
  assert.ok(calling.every(([, , fix]) => fix?.includes("ticket.close") && !fix.includes("core.role")));
});

test("RFC 23 rule 49: an app starts with them, and without their parts nobody can run one", async () => {
  const withParts = all.filter((name) => name !== "core.member.update");
  const app = appOf({ rights: withParts.filter((name) => name !== "core.token.replace") });
  const unknown = { ok: false, code: "action.unknown", message: "There is no such action." };
  const input = { member: "0197f0c2-0000-7000-8000-0000000000a1", role: "core.owner" };
  for (const name of withParts) {
    for (const asker of [ana, tom]) {
      assert.deepEqual(await app.run(name, input, { asker }), unknown);
      const asked = { workspaceId: "A", asker, cause: "command", action: name, input } as const;
      assert.deepEqual(await app.runner.dryRun(asked), unknown);
    }
  }
  assert.deepEqual([app.data.begun, app.data.saved], [0, []]);
});
