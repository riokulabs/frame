import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type DataErrorCode, defineAction, id, string } from "@unpublished/contracts";
import { RaisedDataError, RefusedWriteError } from "@unpublished/data";
import { ana, appOf, codeOf, tom } from "../support/runner.ts";

let runs = 0;
const run = async () => {
  runs += 1;
  return {};
};
const least = { summary: "Test", input: { title: string({ required: true }) }, output: {}, run };
const low = defineAction("note.low", { ...least, risk: "low" });
const risky = defineAction("note.risky", { ...least, risk: "risky" });
const robot = defineAction("note.robot", { ...least, risk: "low", runsAs: "writer" });
const good = { title: "a" };
const denied = { ok: false, code: "access.denied", message: "You may not do this." };
const unknown = { ok: false, code: "action.unknown", message: "There is no such action." };

/** Nothing ran, and no transaction began. */
async function assertNothingRan(app: ReturnType<typeof appOf>, work: () => Promise<void>) {
  runs = 0;
  await work();
  assert.deepEqual([runs, app.data.begun, app.data.saved], [0, 0, []]);
}

test("the first that is wrong is the answer: the action, the right, the input (rule 7)", async () => {
  const app = appOf({ definitions: [low] });
  await assertNothingRan(app, async () => {
    // By who asks: Ana has the right, and Tom has not.
    assert.deepEqual(await app.run("note.nothing", { wrong: 1 }), unknown);
    assert.deepEqual(await app.run("note.nothing", { wrong: 1 }, { asker: tom }), unknown);
    assert.deepEqual(await app.run("note.low", good, { asker: tom }), denied);
    assert.deepEqual(await app.run("note.low", { wrong: "marked" }, { asker: tom }), denied);
    assert.deepEqual(await app.run("note.low", { wrong: "marked" }), {
      ...{ ok: false, code: "input.invalid", message: "The input does not fit the action." },
      fields: ["title", "wrong"],
      faults: [
        { field: "title", expected: "a value" },
        { field: "wrong", expected: "no field with this name" },
      ],
    });
  });
});

test("only an own entry of the catalog is an action, in exactly this form", async () => {
  const app = appOf({ definitions: [low] });
  await assertNothingRan(app, async () => {
    for (const name of ["__proto__", "constructor", "toString", "Note.create", "note.create ", ""]) {
      assert.deepEqual(await app.run(name, good), unknown, name);
    }
  });
});

test("without the right the answer is the same, whatever the action is", async () => {
  const app = appOf({ definitions: [low, risky, robot] });
  await assertNothingRan(app, async () => {
    // The role of `note.robot` may do everything. That gives Tom nothing.
    for (const name of ["note.low", "note.risky", "note.robot", "note.create"]) {
      for (const input of [good, {}, null]) {
        assert.deepEqual(await app.run(name, input, { asker: tom }), denied, name);
      }
    }
  });
});

test("a role counts only in its own workspace", async () => {
  // Ben has a role of the same name in B.
  const app = appOf({ definitions: [low], roles: { "A ana": ["writer"], "B ben": ["writer"] } });
  await assertNothingRan(app, async () => {
    assert.deepEqual(await app.run("note.low", good, { workspaceId: "B" }), denied);
  });
});

test("a role that ends before the transaction no longer counts (rule 28)", async () => {
  let asked = 0;
  const principalsOf = async () => {
    asked += 1;
    return [{ kind: "member", member: "ana", roles: asked === 1 ? ["writer"] : [] } as const];
  };
  // An action with a hook before it asks once before its transaction, too.
  const hooks = [{ owner: "app", hook: { id: "app.none", on: "note.low", at: "before", run() {} } }] as const;
  const app = appOf({ definitions: [low], more: { principalsOf, hooks } });
  runs = 0;
  assert.deepEqual(await app.run("note.low", good), denied);
  assert.deepEqual([runs, asked, app.data.saved], [0, 2, []]);
});

test("S-031 an agent changes nothing, and the command line does nothing risky (rule 44)", async () => {
  const made = appOf({ definitions: [low, risky] });
  // Says yes to everybody, so that only rule 44 is left to refuse.
  const access = {
    ruleOf: () => ({ never: false, sides: [], must: [], where: { and: [] }, params: {} }) as never,
    everywhere: () => true,
    hasRight: () => true,
  };
  const app = appOf({ definitions: [low, risky], more: { access } });
  const agent = { kind: "agent", agents: ["bot"], member: "ana" } as const;
  await assertNothingRan(app, async () => {
    for (const name of ["note.low", "note.risky", "note.create"]) {
      assert.equal(codeOf(await app.run(name, good, { asker: agent })), "approval.not_available", name);
    }
    assert.equal(codeOf(await app.run("note.risky", good, { cause: "command" })), "approval.not_available");
  });
  runs = 0;
  assert.equal((await made.run("note.low", good, { cause: "command" })).ok, true);
  assert.equal((await made.run("note.risky", good)).ok, true);
  assert.equal(runs, 2);
});

test("a function for the risk that forbids, throws or gives a promise: the action never runs", async () => {
  const functions = {
    forbids: () => "forbidden",
    throws: () => {
      throw new Error("marked");
    },
    promises: async () => "low",
  };
  for (const [name, risk] of Object.entries(functions)) {
    const app = appOf({ definitions: [defineAction("note.odd", { ...least, risk: risk as never })] });
    await assertNothingRan(app, async () => {
      assert.deepEqual(
        await app.run("note.odd", good),
        { ok: false, code: "action.forbidden", message: "Nobody may do this." },
        name,
      );
    });
    assert.equal(app.reports.length, name === "forbids" ? 0 : 1, name);
  }
});

test("an input that could change after the check never reaches the code", async () => {
  const seen: unknown[] = [];
  const look = defineAction("note.look", {
    ...{ summary: "Look", input: least.input, output: {} },
    risk: ({ input }) => {
      seen.push(input.title);
      return "low";
    },
    run: async (_, input) => {
      seen.push(input.title);
      return {};
    },
  });
  const app = appOf({ definitions: [look] });
  let reads = 0;
  const next = () => {
    reads += 1;
    return `read ${reads}`;
  };
  const getter = Object.defineProperty({}, "title", { enumerable: true, get: next });
  assert.equal(codeOf(await app.run("note.look", getter)), "input.invalid");
  assert.deepEqual([reads, seen], [0, []]);

  const descriptor = () => ({ value: next(), enumerable: true, configurable: true, writable: true });
  const proxy = new Proxy({ title: "" }, { get: next, getOwnPropertyDescriptor: descriptor });
  assert.equal((await app.run("note.look", proxy)).ok, true);
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
});

test("what is not built yet is refused before any code runs, and never left out", async () => {
  const app = appOf({ definitions: [low] });
  await assertNothingRan(app, async () => {
    const request = { workspaceId: "A", asker: ana, cause: "request", action: "note.low", input: good } as const;
    assert.equal(codeOf(await app.runner.dryRun(request)), "action.not_available");
  });
});

test("an action of a global collection is unknown in an ordinary workspace (rule 7)", async () => {
  const made = appOf({ definitions: [low] });
  const catalog = made.actions.catalog.map((action) => ({
    ...action,
    systemWorkspaceOnly: action.name === "note.low",
  }));
  const app = appOf({ definitions: [low], more: { actions: { ...made.actions, catalog } } });
  await assertNothingRan(app, async () => {
    assert.deepEqual(await app.run("note.low", good), unknown);
  });
});

test("what is not built yet is refused after the action, the right and the input, as in rule 7", async () => {
  const record = "0197f0c2-0000-7000-8000-0000000000a1";
  const about = defineAction("note.about", { ...least, input: { about: id("note") }, risk: "low" });
  const app = appOf({ definitions: [low, about] });
  const dryRun = (action: string, input: unknown, asker: typeof ana | typeof tom = ana) =>
    app.runner.dryRun({ workspaceId: "A", asker, cause: "request", action, input });
  await assertNothingRan(app, async () => {
    const key = "k1";
    assert.deepEqual(await app.run("note.nothing", good, { key }), unknown);
    assert.deepEqual(await dryRun("note.nothing", good), unknown);
    assert.deepEqual(await app.run("note.low", good, { key, asker: tom }), denied);
    assert.deepEqual(await dryRun("note.low", good, tom), denied);
    assert.deepEqual(await app.run("note.about", { about: record }, { asker: tom }), denied);
    assert.equal(codeOf(await app.run("note.low", {}, { key })), "input.invalid");
    assert.equal(codeOf(await dryRun("note.low", {})), "input.invalid");
  });
});

test("(S) what does not hold at the end of an action is told like at its beginning, and saves nothing", async () => {
  const quiet = defineAction("note.quiet", { ...least, input: {}, risk: "low", runsAs: "writer" });
  const outer = defineAction("note.outer", { ...least, input: {}, risk: "low", calls: ["note.low"] });
  const ends = async (code: DataErrorCode, action: string, input: object = {}) => {
    const refuseEnd = () => new RaisedDataError(code, "It stays open.");
    const app = appOf({ definitions: [low, quiet, outer], refuseEnd });
    const answer = await app.run(action, input);
    assert.deepEqual(app.data.saved, []);
    return answer;
  };
  const refusal = (code: string, message: string) => ({ ok: false, code, message });
  for (const code of ["access.denied", "access.restricted"] as const) {
    assert.partialDeepStrictEqual(await ends(code, "note.low", good), refusal(code, "It stays open."));
    // A role or another action had a part in it, and what it knows is not for whoever asked.
    for (const action of ["note.quiet", "note.outer"]) {
      const told = { ...refusal(code, "A part of the action was refused."), action };
      assert.partialDeepStrictEqual(await ends(code, action), told);
    }
  }
});

test("(S) S-055.1 a link whose target has just gone is named to whoever sent it, and the hidden record of an event is not", async () => {
  const ends = async (error: Error, action: string) => {
    const app = appOf({ definitions: [robot], rights: ["note.create", "note.robot"], refuseEnd: () => error });
    const answer = await app.run(action, good);
    assert.deepEqual(app.data.saved, []);
    return answer;
  };
  const gone = ["data.not_found", "There is no such record, or you may not see it.", ["customer"]] as const;
  const [code, message, fields] = gone;
  assert.partialDeepStrictEqual(await ends(new RefusedWriteError(...gone), "note.create"), { code, message, fields });
  const ofEvent = await ends(new RaisedDataError(...gone), "note.create");
  assert.deepEqual([codeOf(ofEvent), "fields" in ofEvent], [code, false]);
  // What code has written with the role of another is not for whoever asked.
  const ofRole = await ends(new RefusedWriteError(...gone), "note.robot");
  assert.deepEqual([codeOf(ofRole), "fields" in ofRole], ["action.failed", false]);
});

test("RFC 24 rule 20: a state that code gives is told like all else that no definition can name", async () => {
  const text = "Code gives a value for note.state. It changes only by its transitions.";
  const making = defineAction("note.making", {
    ...{ ...least, input: {}, risk: "low", writes: ["note"] },
    run: async (ctx: ActionContext) => {
      await ctx.data.note.create({ title: "a" });
      return {};
    },
  });
  const app = appOf({ definitions: [making], refuse: () => new RaisedDataError("action.undeclared", text) });
  const answer = await app.run("note.making", {});
  assert.partialDeepStrictEqual(answer, { ok: false, code: "action.undeclared", action: "note.making" });
  assert.doesNotMatch(JSON.stringify(answer), /note\.state/);
  const [report] = app.reports;
  assert.equal(Object(report?.error).message, `note.making: ${text}`);
  assert.equal(report?.request, Object(answer).request);
  assert.deepEqual(app.data.saved, []);
});

test("one action names 1,000 events at most, also if its code catches the error", async () => {
  const telling = (count: number) =>
    defineAction("note.tell", {
      ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"], emits: ["note.told"] },
      async run(ctx) {
        const { id } = await ctx.data.note.create({ title: "a" });
        for (let sent = 0; sent < count; sent += 1) {
          try {
            ctx.emit("note.told", id);
          } catch {}
        }
        return {};
      },
    });
  const enough = appOf({ definitions: [telling(1000)] });
  assert.equal((await enough.run("note.tell", {})).ok, true);
  const tooMany = appOf({ definitions: [telling(1001)] });
  assert.equal(codeOf(await tooMany.run("note.tell", {})), "action.failed");
  assert.deepEqual(tooMany.data.saved, []);
});
