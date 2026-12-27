import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type ActionContext, type Collection, type CollectionName, defineAction, string } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { onlyFails } from "../support/memory-data.ts";
import { type AppOptions, appOf, settings } from "../support/runner.ts";

type Code = (ctx: ActionContext, input: { title?: string }) => Promise<unknown>;
const actionOf = (run: Code, more: object = {}) =>
  defineAction("note.odd", {
    ...{ summary: "Test", input: { title: string() }, output: {}, risk: "low", writes: ["note"], ...more },
    run: run as never,
  });

/** Runs this code as `note.odd`. It has to fail, and nothing may be saved. */
async function refused(run: Code, { more, ...options }: Omit<AppOptions, "more"> & { more?: object } = {}) {
  const app = appOf({ definitions: [actionOf(run, more)], ...options });
  const answer = await app.run("note.odd", {});
  assert.ok(!answer.ok);
  assert.deepEqual(app.data.saved, []);
  return { answer, app };
}
const texts = ({ reports }: ReturnType<typeof appOf>) =>
  reports.map(({ error }) => (error instanceof Error ? error.message : assert.fail()));
const deniedFor = (title: string) => (_: unknown, values: object) =>
  "title" in values && values.title === title
    ? new RaisedDataError("access.field_denied", `Not ${title}.`, ["billing"])
    : undefined;
const forgotten = "note.odd ended while a call of ctx still ran: ctx.data.note.create. Write await before each call.";
const closed = "note.odd has ended, so its ctx is closed. Write await before each call.";

/** Whether it ends within the next turn. An error counts too. */
const settles = (work: Promise<unknown>) =>
  Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    nextTurn(false),
  ]);

test("the first error of ctx is the answer, also when the code caught it (rule 29)", async () => {
  const hiding: Code = async (ctx) => {
    await ctx.data.note.create({ title: "good" });
    await ctx.data.note.create({ title: "bad" }).catch(() => {});
    await ctx.data.note.create({ title: "worse" }).catch(() => {});
    return {};
  };
  const refuse = (bearers: unknown, values: object) =>
    deniedFor("bad")(bearers, values) ??
    ("title" in values && values.title === "worse" ? new Error("second") : undefined);
  const expected = { ok: false, code: "access.field_denied", message: "Not bad.", fields: ["billing"] };
  assert.deepEqual((await refused(hiding, { refuse })).answer, expected);
  // Nor does another error of the code hide it.
  const throwing: Code = async (ctx, input) => {
    await hiding(ctx, input);
    throw new Error("other");
  };
  const { answer, app } = await refused(throwing, { refuse });
  assert.deepEqual(answer, expected);
  assert.deepEqual(app.reports, []);
});

test("an error of the database that the code caught still reaches `data` as it is", async () => {
  const error = Object.assign(new Error("collision"), { code: "database.conflict" });
  const code: Code = async (ctx) => {
    await ctx.data.note.create({ title: "a" }).catch(() => {});
    return {};
  };
  const { answer, app } = await refused(code, { refuse: () => error });
  assert.equal(answer.code, "system.busy");
  assert.equal(app.reports[0]?.error, error);
});

test("a call without await fails the action, and never the whole app (rule 31)", async () => {
  // An error that nobody waits for would end the process, and node:test fails for one too.
  const calls: Code[] = [
    async (ctx) => {
      ctx.data.note.create({ title: "good" });
      return {};
    },
    async (ctx) => {
      ctx.data.note.create({ title: "bad" });
      return {};
    },
  ];
  for (const code of calls) {
    const { answer, app } = await refused(code, { refuse: deniedFor("bad") });
    assert.equal(answer.code, "action.failed");
    assert.match(answer.request ?? "", /^[1-9][0-9]{11}$/);
    await nextTurn();
    assert.deepEqual(texts(app), [forgotten]);
  }
});

test("a function of the code that nobody waits for does not end the app (rule 31)", async () => {
  for (const title of ["good", "bad"]) {
    let hasGoneOn = false;
    const add = async (ctx: ActionContext) => {
      await ctx.data.note.create({ title });
      hasGoneOn = true;
    };
    const forgets: Code = async (ctx) => {
      add(ctx);
      return {};
    };
    const { answer, app } = await refused(forgets, { refuse: deniedFor("bad") });
    assert.equal(answer.code, "action.failed");
    await nextTurn();
    assert.deepEqual([hasGoneOn, texts(app)], [false, [forgotten]]);
  }
});

test("a ctx that was kept is closed once the code has ended (rule 31)", async () => {
  const kept: ActionContext[] = [];
  const keep =
    (code: Code): Code =>
    (ctx, input) => {
      kept.push(ctx);
      return code(ctx, input);
    };
  const failing = appOf({ definitions: [actionOf(keep(async () => Promise.reject(new Error("no"))))] });
  await failing.run("note.odd", {});
  const collections: unknown[] = [];
  const app = appOf({
    definitions: [
      actionOf(
        keep(async (ctx) => {
          collections.push(ctx.data.note);
          return {};
        }),
      ),
    ],
  });
  assert.equal((await app.run("note.odd", {})).ok, true);
  assert.equal(kept.length, 2);
  const all = () => [...texts(failing), ...texts(app)].filter((text) => text === closed).length;
  /** Uses `ctx` too late. The report has it, so a change is not lost without a word. */
  const late = async (use: () => unknown) => {
    const before = all();
    const given = use();
    assert.equal(all(), before + 1, String(use));
    return given;
  };
  for (const ctx of kept) {
    // An error would end the app here, because nobody may be waiting.
    assert.match(String(await late(() => ctx.now)), /^2/);
    assert.equal(await late(() => ctx.settings), settings);
    assert.match(String(await late(() => ctx.newId())), /^[0-9a-f-]{36}$/);
    assert.equal(await late(() => ctx.emit("note.added", "")), undefined);
    for (const name of ["note", "no such name"]) {
      let note: Collection | undefined;
      await late(() => {
        note = ctx.data[name as CollectionName] as Collection;
      });
      await late(() =>
        settles(note?.create({ title: "late" }) ?? assert.fail()).then((ends) => assert.equal(ends, false)),
      );
    }
    await late(() => settles(ctx.run("note.create", {})).then((ends) => assert.equal(ends, false)));
  }
  const [note] = collections as [Collection];
  await late(() => settles(note.create({ title: "late" })).then((ends) => assert.equal(ends, false)));
  assert.equal(app.data.saved.length, 1);
  assert.deepEqual(app.data.saved[0]?.records, []);
});

test("what the definition does not name is refused, and the report says what is missing (rule 30)", async () => {
  const onlyTitle = { writes: ["note.title"] };
  const cases: [missing: string, code: Code, more?: object][] = [
    ["writes task", async (ctx) => ctx.data.task.create({ title: "a" })],
    ["writes note", async (ctx) => ctx.data.note.create({ title: "a" }), onlyTitle],
    ["writes note.billing", async (ctx) => ctx.data.note.update("", { title: "a", billing: "b" }), onlyTitle],
    ["writes note.billing", async (ctx) => ctx.data.note.add("", { billing: 1 }), onlyTitle],
    ["calls note.create", (ctx) => ctx.run("note.create", {})],
    ["emits note.added", async (ctx) => ctx.emit("note.added", "")],
  ];
  for (const [missing, code, more = {}] of cases) {
    for (const hides of [false, true]) {
      const hiding: Code = async (ctx, input) => {
        await code(ctx, input).catch(() => {});
        return {};
      };
      const { answer, app } = await refused(hides ? hiding : code, { more });
      assert.deepEqual(answer, {
        ...{ ok: false, code: "action.undeclared", action: "note.odd", request: answer.request },
        message:
          "The action did something that its definition does not name. Nothing was saved. Tell the operator the number.",
      });
      const [list, name] = missing.split(" ");
      const text = `note.odd ${missing}, and its definition does not say so. Add "${name}" to ${list}.`;
      assert.deepEqual(texts(app), [text]);
      assert.equal(app.reports[0]?.request, answer.request);
    }
  }
});

test("what is checked is what `data` gets, also when the values change", async () => {
  let asked = 0;
  // The first time somebody asks for its fields, it names only `title`.
  const values = new Proxy({ title: "a", billing: "b" } as Record<string, string>, {
    ownKeys: () => {
      asked += 1;
      return asked === 1 ? ["title"] : ["title", "billing"];
    },
  });
  const given: object[] = [];
  const { data } = appOf();
  const attempt: typeof data.attempt = (workspaceId, work, signal) =>
    data.attempt(
      workspaceId,
      (own) =>
        work({
          ...own,
          begin: (head) => {
            const save = own.begin(head);
            const update = async (_: string, one: object) => {
              given.push(one);
              return { version: 2 };
            };
            const note = { ...onlyFails, update };
            return { ...save, part: (...of) => ({ ...save.part(...of), data: () => note }) };
          },
        }),
      signal,
    );
  const { run } = appOf({
    definitions: [
      actionOf(
        async (ctx) => {
          await ctx.data.note.update("n1", values);
          return {};
        },
        { writes: ["note.title"] },
      ),
    ],
    more: { data: { ...data, attempt } },
  });
  assert.equal((await run("note.odd", {})).ok, true);
  assert.deepEqual(given, [{ title: "a" }]);
});

test("with runsAs the caller hears the code and the action, and the report has the rest (rule 29)", async () => {
  const code: Code = async (ctx) => {
    await ctx.data.note.create({ title: "bad" }).catch((error) => {
      Object.assign(error, { message: "changed", code: "changed" }); // The report has what `data` said.
    });
    return {};
  };
  const { answer, app } = await refused(code, { refuse: deniedFor("bad"), more: { runsAs: "robot" } });
  assert.deepEqual(answer, {
    ...{ ok: false, code: "access.field_denied", message: "A part of the action was refused.", action: "note.odd" },
  });
  assert.deepEqual(
    app.reports.map(({ action, error }) => [action, error]),
    [["note.odd", new RaisedDataError("access.field_denied", "Not bad.", ["billing"])]],
  );
});

test("a connection lost while saving: nobody knows, and there is no second try (rule 26)", async () => {
  const error = Object.assign(new Error("lost"), { code: "database.outcome_unknown" });
  let runs = 0;
  const base = appOf();
  const app = appOf({
    definitions: [
      actionOf(async () => {
        runs += 1;
        return {};
      }),
    ],
    more: {
      data: {
        ...base.data,
        attempt: async (...of) => {
          await base.data.attempt(...of);
          throw error;
        },
      },
    },
  });
  const answer = await app.run("note.odd", {});
  assert.ok(!answer.ok);
  assert.equal(answer.code, "system.outcome_unknown");
  assert.equal(runs, 1);
  assert.deepEqual(app.reports, [{ action: "note.odd", error }]);
});

test("ctx.data can be awaited, returned and written as JSON, and asks for no collection then", async () => {
  const code: Code = async (ctx) => {
    const data = await ctx.data;
    assert.equal(data, ctx.data);
    assert.equal(JSON.stringify({ data }), '{"data":{}}');
    await data.note.create({ title: "a" });
    return {};
  };
  const app = appOf({ definitions: [actionOf(code)] });
  assert.equal((await app.run("note.odd", {})).ok, true);
  assert.deepEqual([app.data.saved.length, app.reports], [1, []]);
});
