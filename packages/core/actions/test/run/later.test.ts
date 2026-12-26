// What `ctx.later` takes and refuses. Whether the row is saved with its action is tested on the databases, in `runtime`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type CatalogField, defineAction } from "@unpublished/contracts";
import { ana, appOf, codeOf } from "../support/runner.ts";

const field = (type: CatalogField["type"], settings: CatalogField["settings"] = {}): CatalogField => ({
  ...{ type, settings, required: true, nullable: false, notEmpty: false },
});
const jobs = {
  "note.tell": { note: field("id") },
  "note.count": {},
  "note.long": { text: field("text", { max: 20_000 }) },
};
const id = "019b0000-0000-7000-8000-000000000001";
const actionOf = (name: string, run: (ctx: ActionContext) => unknown, more: object = {}) =>
  defineAction(name, {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", later: Object.keys(jobs), ...more },
    run: async (ctx: ActionContext) => {
      await run(ctx);
      return {};
    },
  });
const appWith = (run: (ctx: ActionContext) => unknown, more?: object, options: object = {}) =>
  appOf({ definitions: [actionOf("note.odd", run, more)], jobs, ...options });
const messages = ({ reports }: ReturnType<typeof appOf>) => reports.map(({ error }) => (error as Error).message);

test("an action enqueues jobs, each with its checked input, when it is due, who asked and the number of the request", async () => {
  const { run, data } = appWith((ctx) => {
    const input = { note: id.toUpperCase() };
    ctx.later("note.tell", { note: id }, { after: 31_622_400 });
    ctx.later("note.count", {}, {});
    ctx.later("note.count", {}, { after: 0 });
    input.note = "changed";
  });
  assert.equal((await run("note.odd", {})).ok, true);
  const request = data.jobs[0]?.request ?? "";
  assert.match(request, /^[0-9a-f]{32}$/);
  const rest = { asker: ana, request };
  assert.deepEqual(data.jobs, [
    { name: "note.tell", input: { note: id }, after: 31_622_400, ...rest },
    { name: "note.count", input: {}, after: 0, ...rest },
    { name: "note.count", input: {}, after: 0, ...rest },
  ]);
  await run("note.odd", {});
  assert.notEqual(data.jobs[3]?.request, request);
});

test("(S) a wrong job fails the action, also when its code catches the error, and the caller hears no value", async () => {
  const secret = "s3cret";
  const cases: [string, (ctx: ActionContext) => void, RegExp][] = [
    ...[-1, 1.5, 31_622_401, Number.NaN, "5", null].map((after): [string, (ctx: ActionContext) => void, RegExp] => [
      `after ${after}`,
      (ctx) => ctx.later("note.count", {}, { after: after as number }),
      /The job "note\.count" needs a whole number of seconds from 0 to 31622400/,
    ]),
    ["no ID", (ctx) => ctx.later("note.tell", { note: secret }), /The job "note\.tell" gets a wrong input\. note: /],
    ["a field missing", (ctx) => ctx.later("note.tell", {}), /gets a wrong input\. note: /],
    ["another field", (ctx) => ctx.later("note.count", { [secret]: 1 }), /gets a wrong input\./],
    ["no object", (ctx) => ctx.later("note.count", undefined), /gets a wrong input\./],
  ];
  for (const [name, enqueue, message] of cases) {
    const app = appWith((ctx) => {
      try {
        enqueue(ctx);
      } catch {}
    });
    const answer = await app.run("note.odd", {});
    assert.equal(codeOf(answer), "action.failed", name);
    assert.doesNotMatch(JSON.stringify(answer), /s3cret|note\./, name);
    assert.match(messages(app).join("\n"), message, name);
    assert.deepEqual([app.data.jobs, app.data.saved], [[], []], name);
  }
});

test("(S) a job that the definition does not name is undeclared, and nothing is saved", async () => {
  for (const name of ["note.count", "note.nobody", "__proto__"]) {
    const app = appWith(
      (ctx) => {
        try {
          ctx.later(name, {});
        } catch {}
      },
      { later: ["note.tell"] },
    );
    assert.equal(codeOf(await app.run("note.odd", {})), "action.undeclared");
    assert.match(messages(app).join(), /note\.odd enqueues .*, and its definition does not say so\. Add .* to later\./);
    assert.deepEqual(app.data.jobs, []);
  }
});

test("100 jobs in one action and 16,384 bytes in one input are the most, also with the actions that it calls", async () => {
  // {"text":"…"} has 11 bytes beside the text, and "é" has two.
  const ofBytes = (bytes: number) => ({ text: "é".repeat((bytes - 11) / 2) + "x".repeat((bytes - 11) % 2) });
  const many = (count: number) => (ctx: ActionContext) => {
    for (let index = 0; index < count; index += 1) {
      ctx.later("note.count", {});
    }
  };
  const most = appWith((ctx) => {
    many(99)(ctx);
    ctx.later("note.long", ofBytes(16_384));
  });
  assert.equal((await most.run("note.odd", {})).ok, true);
  assert.equal(most.data.jobs.length, 100);
  const long = appWith((ctx) => ctx.later("note.long", ofBytes(16_385)));
  assert.equal(codeOf(await long.run("note.odd", {})), "action.failed");
  assert.match(messages(long).join(), /more than 16384 bytes/);
  const both = appOf({
    definitions: [
      actionOf(
        "note.outer",
        async (ctx) => {
          many(60)(ctx);
          await ctx.run("note.odd", {});
        },
        { calls: ["note.odd"] },
      ),
      actionOf("note.odd", many(41)),
    ],
    jobs,
  });
  assert.equal(codeOf(await both.run("note.outer", {})), "action.failed");
  assert.match(messages(both).join(), /One action enqueues 100 jobs at most/);
  assert.deepEqual(both.data.jobs, []);
});

test("jobs of a called action are saved with the outer one, for whoever asked and not for the role", async () => {
  const outer = (fails: boolean) =>
    appOf({
      definitions: [
        actionOf(
          "note.outer",
          async (ctx) => {
            await ctx.run("note.odd", {});
            assert.ok(!fails);
          },
          { calls: ["note.odd"], later: [] },
        ),
        actionOf("note.odd", (ctx) => ctx.later("note.count", {}), { runsAs: "robot" }),
      ],
      jobs,
    });
  const [works, fails] = [outer(false), outer(true)];
  await works.run("note.outer", {});
  assert.deepEqual(
    works.data.jobs.map(({ name, asker }) => [name, asker]),
    [["note.count", ana]],
  );
  assert.equal(codeOf(await fails.run("note.outer", {})), "action.failed");
  assert.deepEqual(fails.data.jobs, []);
});

test("each try begins without the jobs of the one before", async () => {
  const { run, data } = appWith((ctx) => ctx.later("note.count", {}), {}, { collisions: 2 });
  assert.equal((await run("note.odd", {})).ok, true);
  assert.deepEqual([data.begun, data.jobs.length], [3, 1]);
});

test("after the end of the action, ctx.later has no effect, and the report has it", async () => {
  const over = Promise.withResolvers<void>();
  const app = appWith((ctx) => {
    setImmediate(() => {
      ctx.later("note.count", {});
      over.resolve();
    });
  });
  assert.equal((await app.run("note.odd", {})).ok, true);
  await over.promise;
  assert.deepEqual([app.data.jobs, messages(app).length], [[], 1]);
  assert.match(messages(app).join(), /note\.odd has ended, so its ctx is closed/);
});

test("(S) a request with a token cannot enqueue a job yet", async () => {
  const token = { kind: "token", token: id, member: "ana", scope: "everything" } as const;
  const app = appWith((ctx) => ctx.later("note.count", {}), {}, { more: { principalsOf: principalOfAna } });
  assert.equal(codeOf(await app.run("note.odd", {}, { asker: token })), "action.failed");
  assert.match(messages(app).join(), /cannot do this yet: ctx\.later in a request with a token/);
  assert.deepEqual(app.data.jobs, []);
});
const principalOfAna = async () => [{ kind: "member", member: "ana", roles: ["writer"] }] as const;

test("a before hook cannot enqueue a job", async () => {
  const hook = {
    ...{ id: "app.late", on: "note.odd", at: "before" },
    run: async (ctx: ActionContext) => ctx.later("note.count", {}),
  };
  const app = appWith(() => {}, {}, { more: { hooks: [{ owner: "app", hook }] } });
  assert.equal(codeOf(await app.run("note.odd", {})), "action.hook_failed");
  assert.match(messages(app).join(), /only reads\. It cannot use ctx\.later/);
});

test("(S) where nobody is signed in, only a job with a role of its own is enqueued, and the report says why", async () => {
  const guest = { kind: "system", role: "guest" } as const;
  const known = new Map([
    ["note.count", { input: {} }],
    ["note.robot", { input: {}, runsAs: "robot" }],
  ]);
  const more = { jobs: known, principalsOf: async () => [{ kind: "system", roles: ["writer"] }] as const };
  const enqueue = (name: string) =>
    appWith(
      (ctx) => ctx.later(name, {}),
      { later: [...known.keys()] },
      { jobs: { "note.count": {}, "note.robot": {} }, more },
    );
  const refused = enqueue("note.count");
  assert.equal(codeOf(await refused.run("note.odd", {}, { asker: guest })), "action.failed");
  assert.deepEqual(
    [refused.reports.map(({ error }) => (error as { code?: string }).code), refused.data.jobs],
    [["job.needs_role"], []],
  );
  const allowed = enqueue("note.robot");
  assert.equal((await allowed.run("note.odd", {}, { asker: guest })).ok, true);
  assert.equal(allowed.data.jobs.length, 1);
});
