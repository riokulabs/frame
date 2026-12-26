// What a job starts: how much, for whom, in which chain, and what becomes of it at the end of the job (RFC 43 rules 62 to 67).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HiddenFromJob, type StartingJob } from "@unpublished/actions";
import { type ActionContext, type CatalogField, defineAction } from "@unpublished/contracts";
import { ana, appOf, codeOf, knownJob } from "../support/runner.ts";

const field = (type: CatalogField["type"], settings: CatalogField["settings"] = {}): CatalogField => ({
  ...{ type, settings, required: true, nullable: false, notEmpty: false },
});
const ofNote = { note: field("id", { collection: "note" }) };
const [own, other, longText, robot, ofPlugin] = [
  knownJob("note.count"),
  knownJob("note.tidy"),
  knownJob("note.long", { text: field("text", { max: 20_000 }) }),
  knownJob("note.robot", ofNote, { runsAs: "robot" }),
  knownJob("csat.survey.tell", ofNote, { owner: "csat" }),
];
/** It has a role, and no record that anybody looks up. */
const knownRobot = knownJob("note.sweep", {}, { runsAs: "robot" });
const jobs = [own, other, longText, robot, ofPlugin, knownRobot];
const note = "019b0000-0000-7000-8000-000000000001";
const role = { kind: "system", role: "robot" } as const;

/** One try of the job `note.count`, which only reads. */
function reading(more: Partial<StartingJob> = {}, options: Parameters<typeof appOf>[0] = {}) {
  const app = appOf({ jobs, ...options });
  app.data.running.add("j1 t1");
  const job = { workspaceId: "A", name: "note.count", owner: "app", id: "j1", token: "t1", request: "r1" };
  const starts = app.runner.startsOf({ ...job, asker: ana, startedBy: { asker: ana }, ...more });
  return { ...app, starts, later: starts.later };
}
const chains = (app: Pick<ReturnType<typeof appOf>, "data">) => app.data.jobs.map(({ name, chain }) => [name, chain]);

test("a job that only reads saves what it started with its own end, and starts nothing after it", async () => {
  const due: string[] = [];
  const app = reading({}, { more: { onJobDue: () => due.push("due") } });
  assert.equal(app.starts.end(), undefined, "without another job, it ends as before");
  app.later(other.definition, {}, { after: "2 hours" });
  const save = app.starts.end();
  assert.deepEqual([app.data.jobs, [...app.data.running]], [[], ["j1 t1"]]);
  assert.equal(await save?.(), true);
  const started = { name: "note.tidy", input: {}, after: 7200, asker: ana, request: "r1" };
  assert.deepEqual(app.data.jobs, [{ ...started, chain: { "note.count": 1, "note.tidy": 1 } }]);
  assert.deepEqual([[...app.data.running], due], [[], []]);
  // Asked once more, because nobody heard the first answer.
  assert.deepEqual([await save?.(), app.data.jobs.length], [false, 1]);
  app.starts.close();
  assert.throws(() => app.later(other.definition, {}), /has ended/u);

  const atOnce = reading({}, { more: { onJobDue: () => due.push("due") } });
  atOnce.later(other.definition, {});
  await atOnce.starts.end()?.();
  assert.deepEqual(due, ["due"]);
});

test("(S) 10,000 jobs and 8,000,000 characters are the most of one job, also if its code catches the refusal", async () => {
  const many = reading();
  for (let index = 0; index < 10_000; index += 1) {
    many.later(other.definition, {});
  }
  assert.equal(await many.starts.end()?.(), true);
  assert.equal(many.data.jobs.length, 10_000);

  const text = "x".repeat(16_000);
  const tooMany = reading();
  const tooLong = reading();
  const starting = [
    [tooMany, 10_000, () => tooMany.later(other.definition, {}), /One job enqueues 10000 jobs at most/u],
    // Each of them is small enough.
    [tooLong, 499, () => tooLong.later(longText.definition, { text } as never), /more than 8000000 characters/u],
  ] as const;
  for (const [app, most, start, message] of starting) {
    for (let index = 0; index < most; index += 1) {
      start();
    }
    assert.throws(start, message);
    assert.throws(() => app.starts.end(), message);
    assert.deepEqual([app.data.jobs, [...app.data.running]], [[], ["j1 t1"]]);
  }
});

test("(S) a job hands on who caused it, and never its role, and what needs somebody is refused where nobody is", async () => {
  const secret = "019b0000-0000-7000-8000-0000000000aa";
  const token = { kind: "token", token: "t", member: "ana", scope: "everything" } as const;
  const ofRole = async () => [{ kind: "system", roles: ["robot"] }] as const;
  const app = reading({ asker: role, startedBy: { asker: token, secret } }, { more: { principalsOf: ofRole } });
  app.later(other.definition, {});
  assert.equal(await app.starts.end()?.(), true);
  assert.deepEqual(
    app.data.jobs.map((one) => [one.asker, one.secret]),
    [[token, secret]],
  );

  const nobody = reading({ asker: role, startedBy: { asker: { kind: "system", role: "guest" } } });
  assert.throws(() => nobody.later(other.definition, {}), { code: "job.needs_role" });
  // Only a job of the same owner.
  assert.throws(() => reading().later(ofPlugin.definition, {}), { code: "action.write_not_allowed" });
  const plugin = reading({ name: "csat.survey.tell", owner: "csat", asker: { kind: "system", role: "csat.system" } });
  assert.throws(() => plugin.later(other.definition, {}), { code: "action.write_not_allowed" });
});

test("work at fixed times starts by itself, so nobody else starts it", () => {
  const sweep = { ...knownJob("note.nightly", {}, { runsAs: "robot" }), schedule: {} };
  const app = reading({}, { jobs: [...jobs, sweep] });
  assert.throws(() => app.later(sweep.definition, {}), {
    code: "job.unknown",
    message: /starts by itself at its times/u,
  });
});

test("(S) an ID is looked up with the rights of the job at its end, and one that is hidden keeps everything back", async () => {
  const principalsOf = async (_: unknown, asker: { readonly kind: string }) =>
    asker.kind === "system"
      ? ([{ kind: "system", roles: ["robot"] }] as const)
      : ([{ kind: "member", member: "ana", roles: ["writer"], teams: [] }] as never);
  for (const [asker, readers] of [
    [ana, "ana"],
    [role, "robot"],
  ] as const) {
    const asked: string[] = [];
    let isThere = false;
    const app = reading(
      { asker },
      {
        more: { principalsOf },
        holds: (record) => {
          asked.push(
            ...record.readers.map((one) =>
              "member" in one ? String(one.member) : "roles" in one ? one.roles.join() : "",
            ),
          );
          return isThere;
        },
      },
    );
    app.later(other.definition, {});
    app.later(robot.definition, { note } as never);
    assert.deepEqual(asked, [], "not before the end");
    const save = app.starts.end();
    await assert.rejects(async () => save?.(), HiddenFromJob);
    assert.deepEqual([asked, app.data.jobs, [...app.data.running]], [[readers], [], ["j1 t1"]]);
    const [report] = app.reports;
    assert.deepEqual([report?.action, report?.known?.job, report?.known?.field], ["note.count", "note.robot", "note"]);
    assert.doesNotMatch(JSON.stringify(report), new RegExp(note, "u"));
    isThere = true;
    assert.deepEqual([await save?.(), app.data.jobs.length], [true, 2]);
  }
});

test("(S) whoever was suspended, or whose token has ended, while the code ran starts nothing, also no job with a role", async () => {
  const secret = "019b0000-0000-7000-8000-0000000000aa";
  const token = { kind: "token", token: "t", member: "ana", scope: "everything" } as const;
  const principalsOf = async () => [{ kind: "member", member: "ana", roles: ["writer"] }] as const;
  const ended = new Set([secret]);
  for (const [name, more, options, code] of [
    ["suspended", {}, { more: { principalsOf: async () => [] } }, "auth.principal_inactive"],
    [
      "ended",
      { asker: token, startedBy: { asker: token, secret } },
      { ended, more: { principalsOf } },
      "auth.token_ended",
    ],
    ["no secret", { asker: token }, { more: { principalsOf } }, "auth.token_ended"],
  ] as const) {
    const app = reading(more, options);
    app.later(knownRobot.definition, {});
    await assert.rejects(async () => app.starts.end()?.(), { code }, name);
    assert.deepEqual([app.data.jobs, [...app.data.running]], [[], ["j1 t1"]], name);
  }
  const counts = reading({ asker: token, startedBy: { asker: token, secret } }, { more: { principalsOf } });
  counts.later(knownRobot.definition, {});
  assert.equal(await counts.starts.end()?.(), true);
});

test("(S) a job that starts itself once hands on the rest, and with a second one, also by an action, each is a step", async () => {
  const chain = { "note.count": 32 };
  const handing = reading({ chain, upTo: 7 });
  handing.later(other.definition, {});
  handing.later(own.definition, {});
  await handing.starts.end()?.();
  assert.deepEqual(chains(handing), [
    ["note.tidy", { ...chain, "note.tidy": 1 }],
    ["note.count", chain],
  ]);
  assert.deepEqual(
    handing.data.jobs.map(({ upTo }) => upTo),
    [7, 7],
  );

  const twice = reading({ chain: { "note.count": 3 } });
  for (let count = 0; count < 3; count += 1) {
    twice.later(own.definition, {});
  }
  await twice.starts.end()?.();
  assert.deepEqual(chains(twice), Array(3).fill(["note.count", { "note.count": 4 }]));
  const last = reading({ chain });
  last.later(own.definition, {});
  assert.throws(() => last.later(own.definition, {}), { code: "job.too_many" });
  assert.throws(() => last.starts.end(), { code: "job.too_many" });

  // In a job that changes records, an action that it runs can start it too, before its own code or after it.
  const change = (name: string, calls: readonly string[] = []) =>
    defineAction(name, {
      ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"], calls: [...calls] },
      async run({ later }) {
        later(own.definition, {});
        return {};
      },
    });
  const orders: readonly (readonly [string, number, (ctx: ActionContext) => Promise<unknown>])[] = [
    ["its own code alone", 1, async ({ later }) => later(own.definition, {})],
    ["the action alone", 2, ({ run }) => run("note.again", {})],
    ["the action first", 2, ({ run, later }) => run("note.again", {}).then(() => later(own.definition, {}))],
    [
      "the action last",
      2,
      async ({ run, later }) => {
        later(own.definition, {});
        await run("note.again", {});
      },
    ],
  ];
  for (const [name, count, code] of orders) {
    const definitions = [change("note.count", ["note.again"]), change("note.again")];
    const app = appOf({ jobs, definitions, more: { byRoute: new Set(["note.count"]) } });
    app.data.running.add("j1 t1");
    const job = { id: "j1", token: "t1", request: "r1", startedBy: { asker: ana } };
    const request = { workspaceId: "A", asker: ana, action: "note.count", input: {}, cause: "job", job } as const;
    const answer = await app.runner.runRoute(request, async (ctx) => {
      await code(ctx);
      return { ok: true };
    });
    assert.equal(codeOf(answer), answer, name);
    assert.ok(app.data.jobs.length > 0);
    assert.ok(
      app.data.jobs.every((one) => one.chain?.["note.count"] === count),
      name,
    );
  }
});

test("(S) 100 jobs are the most of a job that changes records, together with the actions that it runs", async () => {
  for (const [count, ends] of [
    [99, undefined],
    [100, "action.failed"],
  ] as const) {
    const again = defineAction("note.again", {
      ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"] },
      async run({ later }) {
        later(other.definition, {});
        return {};
      },
    });
    const outer = defineAction("note.count", {
      ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"], calls: ["note.again"] },
      run: () => assert.fail(),
    });
    const app = appOf({ jobs, definitions: [outer, again], more: { byRoute: new Set(["note.count"]) } });
    app.data.running.add("j1 t1");
    const job = { id: "j1", token: "t1", request: "r1", startedBy: { asker: ana } };
    const request = { workspaceId: "A", asker: ana, action: "note.count", input: {}, cause: "job", job } as const;
    const answer = await app.runner.runRoute(request, async ({ later, run }) => {
      await run("note.again", {});
      for (let index = 0; index < count; index += 1) {
        later(other.definition, {});
      }
      return { ok: true };
    });
    assert.equal("code" in answer ? answer.code : undefined, ends);
    assert.equal(app.data.jobs.length, ends === undefined ? 100 : 0);
  }
});
