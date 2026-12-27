// What `ctx.later` takes and refuses. Whether the row is saved with its action is tested on the databases, in `runtime`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type CatalogField, defineAction, id as idOf } from "@unpublished/contracts";
import { ana, appOf, codeOf, knownJob } from "../support/runner.ts";

const field = (type: CatalogField["type"], settings: CatalogField["settings"] = {}): CatalogField => ({
  ...{ type, settings, required: true, nullable: false, notEmpty: false },
});
const [tell, counting, longText] = [
  knownJob("note.tell", { note: field("id") }),
  knownJob("note.count"),
  knownJob("note.long", { text: field("text", { max: 20_000 }) }),
];
const jobs = [tell, counting, longText];
const id = "019b0000-0000-7000-8000-000000000001";
const actionOf = (name: string, run: (ctx: ActionContext) => unknown, more: object = {}) =>
  defineAction(name, {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", ...more },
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
    ctx.later(tell.definition, { note: id }, { after: "366 days" });
    ctx.later(counting.definition, {}, {});
    ctx.later(counting.definition, {}, { after: "2 hours" });
    input.note = "changed";
  });
  assert.equal((await run("note.odd", {})).ok, true);
  const request = data.jobs[0]?.request ?? "";
  assert.match(request, /^[0-9a-f]{32}$/);
  const rest = { asker: ana, request };
  assert.deepEqual(data.jobs, [
    { name: "note.tell", input: { note: id }, after: 31_622_400, ...rest },
    { name: "note.count", input: {}, after: 0, ...rest },
    { name: "note.count", input: {}, after: 7200, ...rest },
  ]);
  await run("note.odd", {});
  assert.notEqual(data.jobs[3]?.request, request);
});

test("(S) a wrong job fails the action, also when its code catches the error, and the caller hears no value", async () => {
  const secret = "s3cret";
  const cases: [string, (ctx: ActionContext) => void, RegExp][] = [
    ...[5, "1 hours", "367 days", "0 seconds", "5", null].map(
      (after): [string, (ctx: ActionContext) => void, RegExp] => [
        `after ${after}`,
        (ctx) => ctx.later(counting.definition, {}, { after: after as "1 hour" }),
        /The job "note\.count" needs a time up to 366 days as "after"/,
      ],
    ),
    [
      "no ID",
      (ctx) => ctx.later(tell.definition, { note: secret }),
      /The job "note\.tell" gets a wrong input\. note: /,
    ],
    ["a field missing", (ctx) => ctx.later(tell.definition, {} as never), /gets a wrong input\. note: /],
    ["another field", (ctx) => ctx.later(counting.definition, { [secret]: 1 }), /gets a wrong input\./],
    ["no object", (ctx) => ctx.later(counting.definition, undefined as never), /gets a wrong input\./],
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

test("(S) code enqueues only a job of its own owner, and only the object that its file exports", async () => {
  const [ofPlugin, ofOther] = [
    knownJob("csat.survey.tell", {}, { owner: "csat" }),
    knownJob("mail.note.send", {}, { owner: "mail" }),
  ];
  const all = [counting, ofPlugin, ofOther];
  const cases: readonly (readonly [by: string, given: unknown, code: string | undefined])[] = [
    ["note.odd", counting.definition, undefined],
    ["note.odd", ofPlugin.definition, "action.write_not_allowed"],
    ["csat.survey.odd", ofPlugin.definition, undefined],
    ["csat.survey.odd", counting.definition, "action.write_not_allowed"],
    ["csat.survey.odd", ofOther.definition, "action.write_not_allowed"],
    // The old form, a job that no file exports, and an object that only looks like one.
    ["note.odd", "note.count", "job.unknown"],
    ["note.odd", knownJob("note.count").definition, "job.unknown"],
    ["note.odd", { ...counting.definition }, "job.unknown"],
    ["note.odd", undefined, "job.unknown"],
  ];
  for (const [index, [by, given, code]] of cases.entries()) {
    const definition = actionOf(by, (ctx) => {
      try {
        ctx.later(given as typeof counting.definition, {});
      } catch {}
    });
    const app = appOf({ definitions: [definition], jobs: all });
    const answer = await app.run(by, {});
    const codes = app.reports.map(({ error }) => (error as { code?: string }).code);
    assert.deepEqual(
      [codeOf(answer), codes, app.data.jobs.length],
      code === undefined ? [answer, [], 1] : ["action.failed", [code], 0],
      String(index),
    );
  }
});

test("(S) a record that the request named is not looked up for a job, and any other that is hidden ends the action", async () => {
  const [named, hidden] = [id, "019b0000-0000-7000-8000-000000000002"];
  const ofNote = field("id", { collection: "note" });
  const [robot, own] = [
    knownJob("note.robot", { note: ofNote, more: { ...ofNote, required: false } }, { runsAs: "robot" }),
    knownJob("note.own", { note: ofNote }),
  ];
  const asRole = knownJob(
    "note.asRole",
    { note: field("id", { collection: "note", asRole: true }) },
    { runsAs: "robot" },
  );
  const task = knownJob("note.task", { task: field("id", { collection: "task" }) }, { runsAs: "robot" });
  const cases: readonly (readonly [string, typeof robot, Readonly<Record<string, string>>, string | undefined])[] = [
    ["one that the request named, and that is out of sight by now", robot, { note: named }, undefined],
    ["another one", robot, { note: hidden }, "note"],
    ["a good one beside it", robot, { note: named, more: hidden }, "more"],
    ["the same ID in another collection", task, { task: named }, "task"],
    ["for the person: nobody looks", own, { note: hidden }, undefined],
    ["with the role of the job", asRole, { note: hidden }, undefined],
  ];
  for (const [name, one, input, place] of cases) {
    let isOver = false;
    const app = appOf({
      definitions: [
        actionOf(
          "note.odd",
          (ctx) => {
            isOver = true;
            ctx.later(one.definition, input);
          },
          { input: { note: idOf("note", { required: true }) } },
        ),
      ],
      jobs: [one],
      // Ana sees the note that she named only until the action has run. The role sees each.
      holds: ({ id: asked, readers }) => readers[0]?.kind === "system" || (asked === named && !isOver),
    });
    const answer = await app.run("note.odd", { note: named });
    if (place === undefined) {
      assert.deepEqual([answer.ok, app.data.jobs.length], [true, 1], name);
      continue;
    }
    const { ok, code, message } = answer as { ok: boolean; code?: string; message?: string };
    assert.deepEqual(
      { ok, code, message, rest: "fields" in answer },
      { ok: false, code: "data.not_found", message: "There is no such record, or you may not see it.", rest: false },
      name,
    );
    assert.deepEqual([app.data.jobs, app.data.saved], [[], []], name);
    const [{ action, known } = assert.fail()] = app.reports;
    assert.equal(action, "note.odd");
    assert.match(String(known?.what), new RegExp(`gave the job ${one.name} a record in ${place} `));
    assert.doesNotMatch(JSON.stringify(known), /019b0000/);
  }
});

test("(S) for whom a record is looked up: whoever asks, never the role of the code, and in a plugin its role as well", async () => {
  const ofNote = (settings: object = {}) => ({ note: field("id", { collection: "note", ...settings }) });
  const [robot, asRole, ofPlugin] = [
    knownJob("note.robot", ofNote(), { runsAs: "robot" }),
    knownJob("note.asRole", ofNote({ asRole: true }), { runsAs: "robot" }),
    knownJob("csat.survey.tell", ofNote(), { owner: "csat" }),
  ];
  const enqueue = (one: typeof robot) => (ctx: ActionContext) => ctx.later(one.definition, { note: id });
  const calling = actionOf("note.outer", (ctx) => ctx.run("note.odd", {}), { calls: ["note.odd"], runsAs: "writer" });
  const guest = { kind: "system", role: "guest" } as const;
  const nobody = { more: { principalsOf: async () => [{ kind: "system", roles: ["guest", "writer"] }] as const } };
  const [person, role, plugin] = [["ana"], ["robot"], ["csat.system"]];
  const cases: readonly (readonly [
    string,
    readonly ReturnType<typeof actionOf>[],
    object,
    object,
    readonly string[],
  ])[] = [
    ["an action", [actionOf("note.odd", enqueue(robot))], {}, {}, person],
    ["one with the role of the job", [actionOf("note.odd", enqueue(robot), { runsAs: "robot" })], {}, {}, person],
    ["one that an action with a role calls", [calling, actionOf("note.odd", enqueue(robot))], {}, {}, person],
    ["asRole", [actionOf("note.odd", enqueue(asRole))], {}, {}, role],
    ["a plugin", [actionOf("csat.survey.odd", enqueue(ofPlugin))], {}, {}, [...person, ...plugin]],
    [
      "a route where nobody is signed in",
      [actionOf("note.odd", enqueue(robot))],
      nobody,
      { asker: guest },
      ["guest,writer"],
    ],
  ];
  for (const [name, definitions, more, request, readers] of cases) {
    const asked: string[][] = [];
    const app = appOf({
      ...{ definitions, jobs: [robot, asRole, ofPlugin], ...more },
      holds: (record) => {
        asked.push(
          record.readers.map((one) => ("member" in one ? String(one.member) : "roles" in one ? one.roles.join() : "")),
        );
        return false;
      },
    });
    assert.equal(codeOf(await app.run(definitions[0]?.name ?? "", {}, request)), "data.not_found", name);
    assert.deepEqual([asked, app.data.jobs], [[readers], []], name);
  }
});

test("100 jobs in one action and 16,384 bytes in one input are the most, also with the actions that it calls", async () => {
  // {"text":"…"} has 11 bytes beside the text, and "é" has two.
  const ofBytes = (bytes: number) => ({ text: "é".repeat((bytes - 11) / 2) + "x".repeat((bytes - 11) % 2) });
  const many = (count: number) => (ctx: ActionContext) => {
    for (let index = 0; index < count; index += 1) {
      ctx.later(counting.definition, {});
    }
  };
  const most = appWith((ctx) => {
    many(99)(ctx);
    ctx.later(longText.definition, ofBytes(16_384));
  });
  assert.equal((await most.run("note.odd", {})).ok, true);
  assert.equal(most.data.jobs.length, 100);
  const long = appWith((ctx) => ctx.later(longText.definition, ofBytes(16_385)));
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
          { calls: ["note.odd"] },
        ),
        actionOf("note.odd", (ctx) => ctx.later(counting.definition, {}), { runsAs: "robot" }),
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
  const { run, data } = appWith((ctx) => ctx.later(counting.definition, {}), {}, { collisions: 2 });
  assert.equal((await run("note.odd", {})).ok, true);
  assert.deepEqual([data.begun, data.jobs.length], [3, 1]);
});

test("after the end of the action, ctx.later has no effect, and the report has it", async () => {
  const over = Promise.withResolvers<void>();
  const app = appWith((ctx) => {
    setImmediate(() => {
      ctx.later(counting.definition, {});
      over.resolve();
    });
  });
  assert.equal((await app.run("note.odd", {})).ok, true);
  await over.promise;
  assert.deepEqual([app.data.jobs, messages(app).length], [[], 1]);
  assert.match(messages(app).join(), /note\.odd has ended, so its ctx is closed/);
});

test("(S) a job of a request with a token has its secret, and neither the history nor a repeat key does", async () => {
  const token = { kind: "token", token: id, member: "ana", scope: "everything" } as const;
  const [first, second] = ["019b0000-0000-7000-8000-00000000000a", "019b0000-0000-7000-8000-00000000000b"];
  const enqueue = async (ctx: ActionContext) => {
    await ctx.data["note"]?.create({ title: "A" });
    ctx.later(counting.definition, {});
  };
  const app = appWith(enqueue, { writes: ["note"] }, { more: { principalsOf: principalOfAna } });
  const run = (secret?: string) =>
    app.run("note.odd", {}, { key: "once", asker: { ...token, ...(secret !== undefined && { secret }) } });
  assert.equal(codeOf(await run()), "action.failed", "nobody said which secret it was");
  assert.deepEqual(app.data.jobs, []);

  // The program got a new secret, and sends the same request again.
  assert.equal((await run(first)).ok, true);
  assert.equal((await run(second)).ok, true);
  assert.deepEqual(
    app.data.jobs.map(({ asker, secret }) => ({ asker, secret })),
    [{ asker: token, secret: first }],
  );
  assert.deepEqual(
    app.data.saved.map(({ part }) => part.by),
    [token],
  );
});
const principalOfAna = async () => [{ kind: "member", member: "ana", roles: ["writer"] }] as const;

test("a before hook cannot enqueue a job", async () => {
  const hook = {
    ...{ id: "app.late", on: "note.odd", at: "before" },
    run: async (ctx: ActionContext) => ctx.later(counting.definition, {}),
  };
  const app = appWith(() => {}, {}, { more: { hooks: [{ owner: "app", hook }] } });
  assert.equal(codeOf(await app.run("note.odd", {})), "action.hook_failed");
  assert.match(messages(app).join(), /only reads\. It cannot use ctx\.later/);
});

test("(S) where nobody is signed in, only a job with a role of its own is enqueued, and the report says why", async () => {
  const guest = { kind: "system", role: "guest" } as const;
  const robot = knownJob("note.robot", {}, { runsAs: "robot" });
  const more = { principalsOf: async () => [{ kind: "system", roles: ["writer"] }] as const };
  const enqueue = (one: typeof counting) =>
    appWith((ctx) => ctx.later(one.definition, {}), {}, { jobs: [counting, robot], more });
  const refused = enqueue(counting);
  assert.equal(codeOf(await refused.run("note.odd", {}, { asker: guest })), "action.failed");
  assert.deepEqual(
    [refused.reports.map(({ error }) => (error as { code?: string }).code), refused.data.jobs],
    [["job.needs_role"], []],
  );
  const allowed = enqueue(robot);
  assert.equal((await allowed.run("note.odd", {}, { asker: guest })).ok, true);
  assert.equal(allowed.data.jobs.length, 1);
});
