// A request that comes twice with one repeat key: the action runs once, and both get the first answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type ActionDefinition, defineAction, id, state, string } from "@unpublished/contracts";
import { hook } from "../support/before-hooks.ts";
import { type AppOptions, ana, appOf, codeOf } from "../support/runner.ts";

const task = "0197f0c2-0000-7000-8000-000000000001";
const title = { title: string() };
const makes = (run: ActionDefinition["run"], more: object = {}) =>
  defineAction("note.make", {
    summary: "Make",
    input: title,
    output: title,
    risk: "low",
    writes: ["note"],
    run: run as never,
    ...more,
  });
const making = makes((async ({ data }: ActionContext, input: { readonly title: string }) => {
  await data.note.create(input);
  return input;
}) as never);
const key = "k1";

test("(S) the second request gets the first answer, one that sent something else none, and nothing runs again", async () => {
  const app = appOf({ definitions: [making] });
  const make = (value: string, more: object = { key }) => app.run("note.make", { title: value }, more);
  assert.deepEqual(await make("a"), { ok: true, output: { title: "a" }, hidden: false, repeated: false });
  assert.deepEqual(await make("a"), { ok: true, output: { title: "a" }, hidden: false, repeated: true });
  assert.equal(codeOf(await make("b")), "request.key_reused");
  assert.equal(app.data.begun, 1);
  for (const wrong of ["", "k".repeat(191), "k\0", "\ud800"]) {
    assert.equal(codeOf(await make("a", { key: wrong })), "request.invalid");
  }
});

test("(S) a saved answer shows only what the caller may read now, and a state as it was then", async () => {
  const there = [{ collection: "task", id: task, status: "open" }];
  const output = { task: id("task"), status: state("task.status") };
  const told = { task, status: "open" };
  let isHidden = false;
  const app = appOf({
    ...{ there, shows: () => !isHidden, definitions: [makes((async () => told) as never, { input: {}, output })] },
  });
  const tell = () => app.run("note.make", {}, { key });
  assert.deepEqual(await tell(), { ok: true, output: told, hidden: false, repeated: false });
  there.push({ collection: "task", id: task, status: "closed" });
  assert.deepEqual(await tell(), { ok: true, output: told, hidden: false, repeated: true });
  isHidden = true;
  assert.deepEqual(await tell(), { ok: true, output: {}, hidden: true, repeated: true });
});

test("(S) the secret of a new token is not kept, and a repeat makes no second token", async () => {
  const made = { id: task, version: 1, secret: "fwt_marked", endsAt: "2027-03-23T09:00:00.000Z" };
  let count = 0;
  const create = async () => {
    count += 1;
    return made;
  };
  const app = appOf({ rights: ["core.token.create"], more: { tokens: { create } } });
  const ask = () => app.run("core.token.create", { name: "shop", scope: "read" }, { key, cause: "command" });
  assert.equal((await ask()).ok, true);
  assert.equal(codeOf(await ask()), "request.replay_unavailable");
  assert.equal(count, 1);
  assert.doesNotMatch(JSON.stringify([...app.data.answers]), /fwt_marked/u);
});

test("whoever would hear a refusal, or that nobody knows the outcome, gets the answer if it was saved by then", async () => {
  const lost = Object.assign(new Error("lost"), { code: "database.outcome_unknown" });
  const make = (options: AppOptions, more: object = { key }) => {
    const app = appOf({ definitions: [making], ...options });
    return { app, answer: app.run("note.make", { title: "a" }, more) };
  };
  const onSave = () => {
    throw lost;
  };
  assert.equal((await make({ onSave }).answer).ok, true);
  assert.equal(codeOf(await make({ onSave }, {}).answer), "system.outcome_unknown");
  // The first request is saved while a hook of the second one runs, and that hook refuses.
  const other = appOf({ definitions: [making] });
  await other.run("note.make", { title: "a" }, { key });
  const saved = other.data.answers.get(key);
  const refusing = () => {
    assert.ok(saved);
    app.data.answers.set(key, saved);
    throw new Error("no");
  };
  const { app, answer } = make({ more: { hooks: [hook("app.no", refusing, { on: "note.make" })] } });
  assert.deepEqual(await answer, { ok: true, output: { title: "a" }, hidden: false, repeated: true });
});

test("(S) the answer of a route is given again only to whoever may still read each record that the request names", async () => {
  let isHidden = false;
  const input = { task: id("task") };
  const { runner } = appOf({
    ...{ there: [{ collection: "task", id: task }], shows: () => !isHidden },
    definitions: [makes((async () => ({})) as never, { input, output: {} })],
    more: { byRoute: new Set(["note.make"]), run: new Map() },
  });
  const request = { workspaceId: "A", asker: ana, cause: "request", action: "note.make" } as const;
  const ask = (more: string, answer?: string) =>
    runner.runRoute({ ...request, input: { task }, key: more }, async () => ({ ok: true, ...(answer && { answer }) }));
  assert.equal((await ask("k1", "marked")).ok, true);
  assert.deepEqual(await ask("k1"), { ok: true, output: { answer: "marked" }, hidden: false, repeated: true });
  // This one said that its answer is not to be kept.
  assert.equal((await ask("k2")).ok, true);
  assert.equal(codeOf(await ask("k2")), "request.replay_unavailable");
  // 1 MB is kept, and one byte more is not.
  const [largest, larger] = ["a".repeat(1_048_576), "a".repeat(1_048_577)];
  assert.deepEqual([(await ask("k3", largest)).ok, (await ask("k3")).ok], [true, true]);
  assert.deepEqual([(await ask("k4", larger)).ok, codeOf(await ask("k4"))], [true, "request.replay_unavailable"]);
  isHidden = true;
  const refused = await ask("k1");
  assert.equal(codeOf(refused), "request.replay_unavailable");
  assert.doesNotMatch(JSON.stringify(refused), /marked/u);
});
