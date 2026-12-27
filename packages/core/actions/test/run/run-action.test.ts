import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRunner } from "@unpublished/actions";
import { defineAction, id, period, state, string } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { ana, appOf, codeOf, model, tom } from "../support/runner.ts";

const version7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const title = { title: string({ required: true }) };
const addNote = defineAction("note.add", {
  ...{ summary: "Add a note", input: title, output: { note: id("note", { required: true }) } },
  ...{ risk: "low", writes: ["note"] },
  run: async (ctx, input) => ({ note: (await ctx.data.note.create(input)).id }),
});
/** Runs as the role `robot`. */
const robotNote = defineAction("note.robot", {
  ...{ summary: "Add a note", input: title, output: {}, risk: "low", writes: ["note"], runsAs: "robot" },
  run: async (ctx, input) => {
    await ctx.data.note.create(input);
    return {};
  },
});

test("an action of the model saves the same as one from code beside it (rule 49)", async () => {
  const { run, data, reports } = appOf({ definitions: [addNote] });
  const ofModel = await run("note.create", { title: "Hello" });
  const ofCode = await run("note.add", { title: "Hello" });
  const [first, second] = data.saved;
  assert.deepEqual(ofModel, {
    ...{ ok: true, hidden: false, repeated: false },
    output: { id: first?.records[0]?.id, version: 1 },
  });
  assert.deepEqual(ofCode, {
    ...{ ok: true, hidden: false, repeated: false },
    output: { note: second?.records[0]?.id },
  });
  for (const saved of [first, second]) {
    assert.match(saved?.records[0]?.id ?? "", version7);
    assert.match(saved?.head.id ?? "", version7);
    assert.deepEqual(
      saved?.records.map(({ id: _, ...record }) => record),
      [{ collection: "note", title: "Hello" }],
    );
    assert.deepEqual(saved?.bearers, [{ kind: "member", member: "ana", roles: ["writer"] }]);
    assert.deepEqual([saved?.workspaceId, saved?.head.member, saved?.head.cause], ["A", "ana", "request"]);
  }
  // Only what the request itself named is an action of the model that somebody asked for.
  assert.deepEqual(
    [first?.part, second?.part],
    [
      { name: "note.create", by: ana, asked: true },
      { name: "note.add", by: ana },
    ],
  );
  assert.deepEqual(reports, []);
});

test("each caller has a name of its own, which tells nothing about them (rule 36)", async () => {
  const { run, data } = appOf({ roles: { "A ana": ["writer"], "A tom": ["writer"] } });
  await run("note.create", { title: "1" });
  await run("note.create", { title: "2" }, { asker: tom });
  await run(
    "note.create",
    { title: "3" },
    { asker: { kind: "token", token: "t1", member: "ana", scope: "everything" } },
  );
  const callers = data.saved.map(({ head }) => head.caller);
  // The SHA-256 of {"kind":"member","member":"ana"}.
  assert.equal(callers[0], "member:cf559f3fb4cb94c6c5dd2d96ba164e08cdeb428251c9288382bc40b2c12f9fab");
  assert.equal(new Set(callers).size, 3);
});

test("each try has the same time, IDs and input, and reads the roles again (rules 27 and 28)", async () => {
  const seen: unknown[] = [];
  const twice = defineAction("note.twice", {
    ...{ summary: "Look", input: { title: string(), length: period() }, output: {}, risk: "low" },
    run: async (ctx, input) => {
      seen.push([ctx.now, ctx.newId(), ctx.newId(), structuredClone(input)]);
      // Code may change its input. The next try still gets what was checked.
      Object.assign(input, { title: "changed" });
      Object.assign(input.length ?? {}, { start: "changed" });
      return {};
    },
  });
  const { data } = appOf();
  // As after a collision: all that the first try did is gone.
  const again: typeof data = {
    ...data,
    attempt: async (...of) => [await data.attempt(...of), await data.attempt(...of)][1] as never,
  };
  let asked = 0;
  const principalsOf = async () => {
    asked += 1;
    return [{ kind: "member", member: "ana", roles: ["writer"] } as const];
  };
  const { run } = appOf({ definitions: [twice], more: { data: again, principalsOf } });
  assert.equal(
    (await run("note.twice", { title: "a", length: { start: "2026-01-05T09:00:00.000Z", end: null } })).ok,
    true,
  );
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0], seen[1]);
  assert.notEqual((seen[0] as string[])[1], (seen[0] as string[])[2]);
  assert.equal(asked, 2);
});

test("a test can give the time and the IDs, one list for each request (RFC 33)", async () => {
  const asked: string[] = [];
  const newIds = (workspaceId: string) => {
    asked.push(workspaceId);
    const request = asked.length;
    let count = 0;
    return () => {
      count += 1;
      return `0197f0c2-0000-7000-800${request}-00000000000${count}`;
    };
  };
  const now = () => new Date("2026-01-05T09:00:00Z");
  const { run, data } = appOf({ definitions: [addNote], more: { now, newIds } });
  const [first, second] = [run("note.add", { title: "1" }), run("note.create", { title: "2" })];
  assert.deepEqual(asked, ["A", "A"]); // In the order in which they came in.
  assert.ok((await first).ok && (await second).ok);
  assert.deepEqual(
    data.saved.map(({ head, records }) => [head.id, head.now, records[0]?.id, records[0]?.title]).sort(),
    [
      ["0197f0c2-0000-7000-8001-000000000001", "2026-01-05T09:00:00.000Z", "0197f0c2-0000-7000-8001-000000000002", "1"],
      ["0197f0c2-0000-7000-8002-000000000001", "2026-01-05T09:00:00.000Z", "0197f0c2-0000-7000-8002-000000000002", "2"],
    ],
  );
});

test("with runsAs the code has the role alone, and the right stays with who asks (rule 2)", async () => {
  const onlyAna = appOf({
    definitions: [robotNote],
    refuse: (bearers) =>
      bearers.some(({ kind }) => kind === "member")
        ? undefined
        : new RaisedDataError("access.denied", "secret-text", ["billing"]),
  });
  // What only Ana may do fails, and she hears nothing but the code and the name of the action (rule 29).
  assert.deepEqual(await onlyAna.run("note.robot", { title: "x" }), {
    ...{ ok: false, code: "access.denied", message: "A part of the action was refused.", action: "note.robot" },
  });
  assert.deepEqual(onlyAna.data.saved, []);

  const { run, data } = appOf({ definitions: [robotNote] });
  assert.equal((await run("note.robot", { title: "x" })).ok, true);
  assert.deepEqual(data.saved[0]?.bearers, [{ kind: "system", roles: ["robot"] }]);
  assert.deepEqual(data.saved[0]?.part.by, ana);
});

test("two calls at once save only in their own workspace", async () => {
  const { run, data } = appOf({ definitions: [addNote], roles: { "A ana": ["writer"], "B ana": ["writer"] } });
  const calls = ["A", "B", "A", "B"].map((workspaceId) =>
    run("note.add", { title: `for ${workspaceId}` }, { workspaceId }),
  );
  assert.ok((await Promise.all(calls)).every(({ ok }) => ok));
  assert.deepEqual(data.saved.map(({ workspaceId, records }) => [workspaceId, records[0]?.title]).sort(), [
    ["A", "for A"],
    ["A", "for A"],
    ["B", "for B"],
    ["B", "for B"],
  ]);
});

test("the answer leaves out what the caller may not read, and says so (rule 43)", async () => {
  const twoNotes = defineAction("note.two", {
    summary: "Add two notes",
    input: {},
    output: { open: id("note"), closed: id("note"), none: id("note") },
    ...{ risk: "low", writes: ["note"] },
    run: async (ctx) => ({
      open: (await ctx.data.note.create({ title: "open", billing: "marked" })).id,
      closed: (await ctx.data.note.create({ title: "closed", billing: "marked" })).id,
    }),
  });
  const { run, data } = appOf({ definitions: [twoNotes], shows: (_, values) => values.title !== "closed" });
  const answer = await run("note.two", {});
  assert.deepEqual(answer, {
    ...{ ok: true, hidden: true, repeated: false },
    output: { open: data.saved[0]?.records[0]?.id },
  });
  // Who may create with a field and not read it does not get it back.
  assert.doesNotMatch(JSON.stringify([answer, await run("note.create", { title: "a", billing: "marked" })]), /marked/);
});

test("a state is left out until it is known of which record it is", async () => {
  const told = defineAction("task.told", {
    ...{ summary: "Tell a state", input: {}, output: { status: state("task.status") }, risk: "low" },
    run: async () => ({ status: "marked" }),
  });
  const { run } = appOf({ definitions: [told] });
  assert.deepEqual(await run("task.told", {}), { ok: true, output: {}, hidden: true, repeated: false });
});

test("RFC 23 rule 17: no runner is made for an app with a wrong hook, with one that would run, or without the function of an action", () => {
  const { actions, data } = appOf({ definitions: [addNote] });
  const options = {
    ...{
      actions,
      data,
      model,
      plugins: ["csat"],
      hooks: [],
      access: { ruleOf: () => assert.fail(), everywhere: () => assert.fail(), hasRight: () => assert.fail() },
      run: new Map([["note.add", addNote.run]]),
    },
    ...{ principalsOf: async () => [], contextOf: () => assert.fail(), report: () => {} },
  };
  assert.equal(makeRunner(options).ok, true);
  const hook = { id: "csat.ask", on: "note.add", at: "before", run: async () => {} };
  const withHook = (more: object) => makeRunner({ ...options, hooks: [{ owner: "csat", hook: { ...hook, ...more } }] });
  const wrong = withHook({ on: "note.ad" });
  assert.deepEqual(wrong.ok ? [] : wrong.problems.map(({ where }) => where), [["csat: csat.ask: on"]]);
  const resting = withHook({ on: "legal.hold.create" });
  assert.deepEqual(resting.ok && resting.resting, [{ id: "csat.ask", on: "legal.hold.create" }]);
  assert.equal(withHook({}).ok, true);
  assert.deepEqual(withHook({ at: "inside" }), {
    ok: false,
    problems: [
      {
        code: "action.invalid_hook",
        message: 'csat.ask would have to run, and the framework cannot run a hook with "at": "inside" yet.',
        where: ["csat: csat.ask"],
        fix: "take the hook out until it can.",
      },
    ],
  });
  assert.throws(
    () => makeRunner({ ...options, run: new Map() }),
    new TypeError("The function of note.add is missing."),
  );
});

test("whoever asks stays the same, also when the request changes while the action runs", async () => {
  const asker = { kind: "member", member: "ana" };
  const { run, data } = appOf({ definitions: [addNote] });
  const answer = run("note.add", { title: "a" }, { asker: asker as typeof ana });
  asker.member = "tom";
  assert.equal((await answer).ok, true);
  assert.deepEqual([data.saved[0]?.part.by, data.saved[0]?.head.member], [ana, "ana"]);
});

test("(S) the action of a route runs only with the function of that route, and no other action can call it", async () => {
  const byItself = async () => ({});
  const ofRoute = defineAction("note.send", {
    ...{ summary: "POST /notes", input: title, output: {}, risk: "risky", writes: ["note"], run: byItself },
  });
  const outer = defineAction("note.outer", {
    ...{ summary: "Calls it", input: {}, output: {}, risk: "low", calls: ["note.send"] },
    run: async (ctx) => {
      await ctx.run("note.send", { title: "by another action" });
      return {};
    },
  });
  const { run, runner, data } = appOf({
    definitions: [ofRoute, outer],
    more: { byRoute: new Set(["note.send"]), run: new Map([[outer.name, outer.run]]) },
  });
  assert.equal(codeOf(await run("note.send", { title: "by its name" })), "action.unknown");
  assert.equal(codeOf(await run("note.outer", {})), "action.unknown");
  const request = {
    workspaceId: "A",
    asker: ana,
    cause: "request",
    action: "note.send",
    input: { title: "a" },
  } as const;
  assert.equal(
    codeOf(await runner.runRoute({ ...request, action: "note.outer" }, async () => ({ ok: true }))),
    "action.unknown",
  );
  assert.deepEqual(data.saved, []);
  const answer = await runner.runRoute(request, async (ctx, { title }) => {
    await ctx.data.note.create({ title });
    return { ok: true };
  });
  assert.equal(answer.ok, true);
  assert.equal(data.saved.length, 1);
});
