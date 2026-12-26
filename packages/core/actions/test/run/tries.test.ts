import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type ActionContext, defineAction, id } from "@unpublished/contracts";
import { collision } from "../support/memory-data.ts";
import { type AppOptions, appOf, codeOf } from "../support/runner.ts";

const actionOf = (run: (ctx: ActionContext) => Promise<unknown>) =>
  defineAction("note.odd", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"] },
    run: run as never,
  });
const busy = {
  ...{ ok: false, code: "system.busy", message: "Too much is going on at once. Nothing was saved. Try again." },
};
const tooSlow = {
  ...{ ok: false, code: "action.too_slow", message: "The action took longer than 5 seconds. Nothing was saved." },
};

/** Runs this code, whose time ends when the test calls `end`. No test waits for 5 seconds. */
function timed(run: (ctx: ActionContext, end: () => void) => Promise<unknown>, options: AppOptions = {}) {
  const time = new AbortController();
  const asked = mock.method(AbortSignal, "timeout", () => time.signal);
  const end = () => time.abort(new DOMException("The time is over.", "TimeoutError"));
  const app = appOf({ definitions: [actionOf((ctx) => run(ctx, end))], ...options });
  const answer = app.run("note.odd", {});
  return { app, asked, answer, end };
}
const closed = "note.odd has ended, so its ctx is closed. Write await before each call.";
const lateTexts = ({ reports }: ReturnType<typeof appOf>) =>
  reports.map(({ error }) => (error instanceof Error ? error.message : error));
test.afterEach(() => mock.restoreAll());

test("after a collision the action runs again, 3 times at most, so 4 times in all (rule 26)", async () => {
  const cases = [
    { collisions: 1, runs: 2, saved: 1 },
    { collisions: 3, runs: 4, saved: 1 },
    { collisions: 4, runs: 4, saved: 0 },
  ];
  for (const { collisions, runs, saved } of cases) {
    const ids: string[] = [];
    const code = async (ctx: ActionContext) => {
      ids.push((await ctx.data.note.create({ title: "a" })).id);
      return {};
    };
    const app = appOf({ definitions: [actionOf(code)], collisions });
    const answer = await app.run("note.odd", {});
    assert.deepEqual([ids.length, new Set(ids).size], [runs, 1]);
    assert.equal(app.data.saved.length, saved);
    // What the tries before had written is gone.
    assert.deepEqual(app.data.saved.flatMap(({ records }) => records).length, saved);
    if (saved === 0) {
      assert.deepEqual(answer, busy);
    } else {
      assert.equal(answer.ok, true);
    }
  }
});

/** Says of each context, by its name and how often there was one, whether something in it was forgotten. */
function forgetting(...forgotten: string[]) {
  const seen: string[] = [];
  const inOwnContext: NonNullable<AppOptions["more"]>["inOwnContext"] = ({ action, hook = action }, run) => {
    seen.push(hook);
    const name = `${hook} ${seen.filter((one) => one === hook).length}`;
    return run(() => !forgotten.includes(name));
  };
  return { seen, inOwnContext };
}
const adding = async (ctx: ActionContext) => {
  await ctx.data.note.create({ title: "a" });
  return {};
};

test("each try is watched for itself, and only a clean one is saved (RFC 11 rule 52)", async () => {
  for (const [forgotten, saved] of [
    ["", 1],
    ["note.odd 2", 0],
  ] as const) {
    const { seen, inOwnContext } = forgetting(forgotten);
    const app = appOf({ definitions: [actionOf(adding)], collisions: 1, more: { inOwnContext } });
    const answer = await app.run("note.odd", {});
    assert.deepEqual([seen, app.data.saved.length], [["note.odd", "note.odd"], saved]);
    assert.equal(codeOf(answer), saved === 1 ? answer : "action.failed");
  }
});

test("(S) a check that a before hook forgot counts in every try, also for a called and for a plain action (RFC 11 rule 52)", async () => {
  const outer = defineAction("note.outer", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", calls: ["note.odd"] },
    run: async (ctx) => {
      await ctx.run("note.odd", {});
      return {};
    },
  });
  const hook = (on: string, optional: boolean) => ({
    owner: "app",
    hook: {
      id: "app.guard",
      on,
      at: "before",
      run: () => (on === "note.create" ? { input: { title: "changed" } } : undefined),
      optional,
    },
  });
  for (const [asked, on, optional] of [
    ["note.odd", "note.odd", false],
    ["note.outer", "note.odd", false],
    ["note.create", "note.create", false],
    ["note.create", "note.create", true],
  ] as const) {
    // The hook ran before the try that collides, or in it, and not again.
    const { seen, inOwnContext } = forgetting("app.guard 1");
    const definitions = [actionOf(adding), outer];
    const more = { inOwnContext, hooks: [hook(on, optional)] };
    const app = appOf({ definitions, collisions: 1, more });
    const answer = await app.run(asked, asked === "note.create" ? { title: "a" } : {});
    assert.equal(seen.filter((one) => one === "app.guard").length, 1);
    const titles = app.data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
    assert.deepEqual(titles, optional ? ["changed"] : [], asked);
    const { code, action, hook: named } = answer as { code?: string; action?: string; hook?: string };
    assert.deepEqual(
      [code, action, named],
      optional ? [undefined, undefined, undefined] : ["action.hook_failed", on, "app.guard"],
    );
  }
});

test("only a collision leads to another try, also one that the code caught", async () => {
  let runs = 0;
  const create = async (ctx: ActionContext) => {
    runs += 1;
    await ctx.data.note.create({ title: "a" }).catch(() => {});
    return {};
  };
  const caught = appOf({ definitions: [actionOf(create)], refuse: () => (runs === 1 ? collision() : undefined) });
  assert.equal((await caught.run("note.odd", {})).ok, true);
  assert.deepEqual([runs, caught.data.saved.length, caught.reports], [2, 1, []]);

  runs = 0;
  const error = new Error("of the code");
  const throwing = appOf({
    definitions: [
      actionOf(async () => {
        runs += 1;
        throw error;
      }),
    ],
  });
  assert.equal(codeOf(await throwing.run("note.odd", {})), "action.failed");
  assert.deepEqual([runs, throwing.reports.map((report) => report.error)], [1, [error]]);
});

test("a right that ends between two tries no longer counts (rule 28)", async () => {
  let runs = 0;
  const principalsOf = async () => [{ kind: "member", member: "ana", roles: runs === 0 ? ["writer"] : [] } as const];
  const code = async () => {
    runs += 1;
    return {};
  };
  const app = appOf({ definitions: [actionOf(code)], collisions: 1, more: { principalsOf } });
  assert.deepEqual(await app.run("note.odd", {}), {
    ok: false,
    code: "access.denied",
    message: "You may not do this.",
  });
  assert.deepEqual([runs, app.data.saved], [1, []]);
});

test("an action goes on to its end when nobody waits for the answer (rule 9)", async () => {
  const gate = Promise.withResolvers<void>();
  const app = appOf({
    definitions: [
      actionOf(async (ctx) => {
        await gate.promise;
        await ctx.data.note.create({ title: "a" });
        return {};
      }),
    ],
  });
  app.run("note.odd", {});
  await nextTurn();
  gate.resolve();
  await nextTurn();
  assert.equal(app.data.saved[0]?.records.length, 1);
});

test("an action has 5 seconds, all tries together, and then nothing is saved (rule 10)", async () => {
  const never = timed(async (ctx, end) => {
    await ctx.data.note.create({ title: "a" });
    setImmediate(end);
    return new Promise(() => {}); // It never gives back control.
  });
  assert.deepEqual(await never.answer, tooSlow);
  assert.deepEqual(never.app.data.saved, []);
  assert.deepEqual(
    never.asked.mock.calls.map((call) => call.arguments),
    [[5000]],
  );
  mock.restoreAll();

  let runs = 0;
  const again = timed(
    async (_, end) => {
      runs += 1;
      if (runs === 2) {
        end();
      }
      return {};
    },
    { collisions: 2 },
  );
  assert.deepEqual(await again.answer, tooSlow);
  assert.deepEqual([runs, again.app.data.saved], [2, []]);
  assert.equal(again.asked.mock.callCount(), 1);
});

test("a function that nobody waits for may also use ctx only after the end (rule 31)", async () => {
  let hasGoneOn = false;
  const add = async (ctx: ActionContext) => {
    await nextTurn();
    await ctx.data.note.create({ title: "late" });
    hasGoneOn = true;
  };
  const app = appOf({
    definitions: [
      actionOf(async (ctx) => {
        add(ctx);
        return {};
      }),
    ],
  });
  assert.equal((await app.run("note.odd", {})).ok, true);
  await nextTurn();
  await nextTurn();
  assert.deepEqual([hasGoneOn, app.data.saved[0]?.records, lateTexts(app)], [false, [], [closed, closed]]);
});

test("code that is still running after its time changes nothing any more", async () => {
  const gate = Promise.withResolvers<void>();
  let hasGoneOn = false;
  const { answer, app } = timed(async (ctx, end) => {
    setImmediate(end);
    await gate.promise;
    await ctx.data.note.create({ title: "late" });
    hasGoneOn = true;
  });
  assert.deepEqual(await answer, tooSlow);
  gate.resolve();
  await nextTurn();
  assert.deepEqual([hasGoneOn, app.data.saved], [false, []]);
  assert.deepEqual(lateTexts(app), [closed, closed]);
});

test("a connection lost while saving stays the answer, also when the time ends then", async () => {
  const lost = Object.assign(new Error("lost"), { code: "database.outcome_unknown" });
  const base = appOf();
  const { answer, end } = timed(async () => ({}), {
    more: {
      data: {
        ...base.data,
        attempt: async (...of) => {
          await base.data.attempt(...of);
          end();
          throw lost;
        },
      },
    },
  });
  assert.equal(((await answer) as { code?: string }).code, "system.outcome_unknown");
});

test("the time counts from the look for the records of the input on, also if that never answers (rule 10)", async () => {
  const time = new AbortController();
  mock.method(AbortSignal, "timeout", () => time.signal);
  const link = defineAction("note.link", {
    ...{ summary: "Test", input: { note: id("note") }, output: {}, risk: "low" },
    run: async () => assert.fail(),
  });
  const { data } = appOf();
  const missing = () => new Promise<never>(() => {});
  const attempt: typeof data.attempt = (workspace, work, signal) =>
    data.attempt(workspace, (one) => work({ ...one, missing }), signal);
  // With a hook before the action, this question comes before the transaction.
  const hooks = [{ owner: "app", hook: { id: "app.none", on: "note.link", at: "before", run() {} } }] as const;
  const apps = [{}, { hooks }].map((more) =>
    appOf({ definitions: [link], more: { data: { ...data, missing, attempt }, ...more } }),
  );
  const answers = apps.map((app) => app.run("note.link", { note: "0197f0c2-0000-7000-8000-000000000001" }));
  await nextTurn();
  time.abort(new DOMException("The time is over.", "TimeoutError"));
  assert.deepEqual(await Promise.all(answers), [tooSlow, tooSlow]);
  assert.deepEqual([data.begun, apps.map(({ reports }) => reports)], [0, [[], []]]);
});

test("the time can also end outside the code: before a try, and while `data` saves", async () => {
  let runs = 0;
  const code = async () => {
    runs += 1;
    return runs === 1 ? {} : new Promise(() => {});
  };
  let asked = 0;
  const principalsOf = async () => {
    asked += 1;
    if (asked === 2) {
      between.end(); // In the second try, before its code.
    }
    return [{ kind: "member", member: "ana", roles: ["writer"] } as const];
  };
  const between = timed(code, { collisions: 1, more: { principalsOf } });
  assert.deepEqual(await between.answer, tooSlow);
  assert.deepEqual([runs, between.app.data.saved], [1, []]);
  mock.restoreAll();

  const { data } = appOf();
  const attempt: typeof data.attempt = (workspaceId, work, signal) =>
    data.attempt(
      workspaceId,
      async (own) => {
        const answer = await work(own);
        saving.end();
        return answer;
      },
      signal,
    );
  const saving = timed(async () => ({}), { more: { data: { ...data, attempt } } });
  assert.deepEqual(await saving.answer, tooSlow);
  assert.deepEqual([saving.app.reports, data.saved], [[], []]);
});

test("whoever still waits for a thing when the time is over hears that trying again helps, and nobody else", async () => {
  const late = () => Object.assign(new Error("It took too long."), { code: "database.too_slow" });
  const never = new Promise<never>(() => {});
  /** What happens at the end of each try. The time is over in the last one, in its code or right after it. */
  type Ends = readonly ((waits: (isWaiting: boolean) => void) => Error | undefined)[];
  const waiting: Ends[number] = (waits) => {
    waits(true);
    return undefined;
  };
  const had: Ends[number] = (waits) => {
    waits(true);
    waits(false);
    return undefined;
  };
  const cases: [string, Ends, object][] = [
    ["while it waits", [waiting], busy],
    ["once it has it", [had], tooSlow],
    [
      "in the code of the next try, because the wait ended without it",
      [(waits) => waiting(waits) ?? collision()],
      busy,
    ],
    ["in the code of the next try, after it had it", [(waits) => had(waits) ?? collision()], tooSlow],
    ["the server ended the wait", [(waits) => waiting(waits) ?? late()], busy],
    ["the server ended another statement", [late], tooSlow],
  ];
  for (const [what, ends, expected] of cases) {
    let tried = 0;
    const left = [...ends];
    const { app, answer, end } = timed(
      async (ctx) => {
        tried += 1;
        await ctx.data.note.create({ title: "a" });
        if (tried <= ends.length) {
          return {};
        }
        end();
        return never;
      },
      {
        refuseEnd: ({ waits }) => {
          const refusal = left.shift()?.(waits ?? assert.fail());
          if (refusal === undefined) {
            end();
          }
          return refusal;
        },
      },
    );
    assert.deepEqual(await answer, expected, what);
    assert.deepEqual(app.data.saved, [], what);
    mock.restoreAll();
  }
});
