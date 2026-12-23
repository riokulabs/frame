// The actions of the framework, and that no code of an app or a plugin takes part in them (RFC 38 rule 11).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Author, makeCatalog } from "@unpublished/actions";
import { orderHooks } from "../src/run/hook-order.ts";
import type { GivenHook } from "../src/run/read-hook.ts";
import { model, modelOf } from "./fixtures/helpdesk-model.ts";
import { goodCatalog, least } from "./support/good-catalog.ts";
import { ana, appOf, tom } from "./support/runner.ts";

const both = ["core.role.give", "core.role.take"];
const always = { required: true, nullable: false, notEmpty: false };
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], calls: [], emits: [] };
const ofRole = {
  ...{ owner: "core", source: "code", version: 1 },
  input: {
    member: { type: "id", settings: { collection: "core.member" }, ...always },
    role: { type: "string", settings: { max: 40 }, required: true, nullable: false, notEmpty: true },
  },
  output: { changed: { type: "boolean", settings: {}, ...always } },
  ...{ takesVersion: false, systemWorkspaceOnly: false, ...nothing, risk: "low" },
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

test("RFC 38 rule 11: each app has the two actions for roles, also one without a collection", () => {
  assert.deepEqual(goodCatalog(modelOf([])), [
    { ...ofRole, name: "core.role.give", summary: "Give a role to a member", permissions: ["core.role.give"] },
    { ...ofRole, name: "core.role.take", summary: "Take a role from a member", permissions: ["core.role.take"] },
  ]);
});

test("RFC 38 rule 11: no action calls one of them, and none is named as what could be meant", () => {
  // Each may call the action of the other one.
  const known = (ofCsat: string, ofTicket: string) =>
    `write one of these: csat.survey.create, csat.survey.delete, csat.survey.restore, ${ofCsat}csat.survey.update, ` +
    "customer.create, customer.delete, customer.restore, customer.update, message.create, ticket.close, " +
    `ticket.create, ticket.delete, ticket.reopen, ticket.restore, ${ofTicket}ticket.update, ticket.wait.`;
  const says = (name: string, call: string) => `${name} says that it calls ${call}, which does not exist.`;
  assert.deepEqual(
    problemsIn(byApp({ calls: both }), byPlugin("csat", { name: "csat.survey.test", calls: both })).map(
      ({ code, message, fix }) => [code, message, fix],
    ),
    [
      ...both.map((call) => ["action.unknown_call", says("ticket.test", call), known("csat.survey.test, ", "")]),
      ...both.map((call) => ["action.unknown_call", says("csat.survey.test", call), known("", "ticket.test, ")]),
    ],
  );
});

test("RFC 14 rule 4: nobody else defines an action of the framework, also none that is not there", () => {
  const names = [...both, "core.role.drop", "core.member.export"].map((name) => ({ name }));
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
  for (const owner of ["app", "csat"]) {
    const given = (hook: object): GivenHook => ({ owner, hook: { run, ...hook }, mayWrite: ["ticket", "core.member"] });
    const on = both.flatMap((name) => [
      given({ id: `${owner}.a-${name.slice(10)}`, on: name, at: "before", optional: true }),
      given({ id: `${owner}.b-${name.slice(10)}`, on: name, at: "inside" }),
    ]);
    const says = (name: string) => [
      "action.invalid_hook",
      `on is ${name}, and no hook takes part in an action of the framework.`,
      "take the hook out.",
    ];
    assert.deepEqual(wrong(on), [says(both[0] ?? ""), says(both[0] ?? ""), says(both[1] ?? ""), says(both[1] ?? "")]);
  }
  const calling = wrong([
    { owner: "csat", hook: { id: "csat.c", on: "ticket.create", at: "inside", calls: both, run } },
  ]);
  assert.deepEqual(
    calling.map(([code, message]) => [code, message]),
    both.map((name) => ["action.invalid_hook", `The definition says that it calls ${name}, which does not exist.`]),
  );
  const twice = { id: "csat.d", on: "core.role.give", at: "inside", calls: ["core.role.give"], run };
  assert.deepEqual(
    wrong([{ owner: "csat", hook: twice }]).map(([, message]) => message),
    [
      "on is core.role.give, and no hook takes part in an action of the framework.",
      "The definition says that it calls core.role.give, which does not exist.",
    ],
  );
  assert.ok(calling.every(([, , fix]) => fix?.includes("ticket.close") && !fix.includes("core.role")));
});

test("RFC 23 rule 49: an app starts with them, and until they are built nobody can run one", async () => {
  const app = appOf({ rights: both });
  const unknown = { ok: false, code: "action.unknown", message: "There is no such action." };
  const input = { member: "0197f0c2-0000-7000-8000-0000000000a1", role: "owner" };
  for (const name of both) {
    for (const asker of [ana, tom]) {
      assert.deepEqual(await app.run(name, input, { asker }), unknown);
      const asked = { workspaceId: "A", asker, cause: "command", action: name, input } as const;
      assert.deepEqual(await app.runner.dryRun(asked), unknown);
    }
  }
  assert.deepEqual([app.data.begun, app.data.saved], [0, []]);
});
