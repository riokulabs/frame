// What code can start after an event: how much, for whom, and what becomes of the change if it fails. What an event says of a
// record is tested in `data`, and that all of it is saved together on the databases, in `runtime`.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionContext, CatalogField, Follow } from "@unpublished/contracts";
import { defineAction } from "@unpublished/contracts";
import type { Happened } from "@unpublished/data";
import { type AppOptions, ana, appOf, codeOf, knownJob } from "../support/runner.ts";

const field = (settings: CatalogField["settings"]): CatalogField => ({
  ...{ type: "id", settings, required: true, nullable: false, notEmpty: false },
});
const [tell, robot, trusting] = [
  knownJob("note.tell"),
  knownJob("note.robot", { note: field({ collection: "note" }) }, { runsAs: "robot" }),
  knownJob("note.trust", { note: field({ collection: "note", asRole: true }) }, { runsAs: "robot" }),
];
const ofDiary = knownJob("diary.page.write", { note: field({ collection: "note" }) }, { owner: "diary" });
const [first, second] = ["019b0000-0000-7000-8000-000000000001", "019b0000-0000-7000-8000-000000000002"] as const;
const happenedTo = (record: string, name = "note.updated", more: Partial<Happened> = {}): Happened => ({
  ...{ name, record, version: 2, changed: ["title"], isOfChange: true },
  ...more,
});

interface Given extends AppOptions {
  readonly happened: readonly Happened[];
  readonly code?: (ctx: ActionContext) => void;
  /** Such as `runsAs`. */
  readonly action?: object;
  /** Whose code follows. */
  readonly owner?: string;
}
/** An action after which these run, by the name of the event. */
function followedBy(follows: Readonly<Record<string, Follow | readonly Follow[]>>, given: Given) {
  const { code = () => {}, action, more, owner = "app", ...options } = given;
  const byEvent = Object.entries(follows).map(
    ([event, all]) => [event, [all].flat().map((follow) => ({ file: "jobs/follow.ts", follow, owner }))] as const,
  );
  const odd = defineAction("note.odd", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", ...action },
    run: async (ctx: ActionContext) => {
      code(ctx);
      return {};
    },
  });
  const jobs = [tell, robot, trusting, ofDiary];
  return appOf({ definitions: [odd], jobs, ...options, more: { ...more, follows: new Map(byEvent) } });
}

test("what follows runs once for each event, in their order, with an event that nobody can change", async () => {
  const seen: unknown[] = [];
  const note: Follow = ({ event }) => {
    seen.push(event);
    assert.ok(Object.isFrozen(event) && Object.isFrozen(event.changed));
  };
  const now = new Date("2027-01-01T08:00:00.000Z");
  const due: string[] = [];
  const app = followedBy(
    { "note.updated": [note, ({ later }) => later(tell.definition, {})], "note.sent": note },
    {
      happened: [
        happenedTo(second, "note.sent", { changed: [] }),
        happenedTo(first),
        happenedTo(second, "note.created"),
      ],
      more: { now: () => now, onJobDue: () => due.push("due") },
    },
  );
  assert.equal((await app.run("note.odd", {})).ok, true);
  const at = now.toISOString();
  assert.deepEqual(seen, [
    { name: "note.sent", record: second, version: 2, at, changed: [] },
    { name: "note.updated", record: first, version: 2, at, changed: ["title"] },
  ]);
  assert.deepEqual(
    app.data.jobs.map(({ name, asker }) => [name, asker]),
    [["note.tell", ana]],
  );
  assert.deepEqual(due, ["due"]);
});

test("each that follows an event starts 10 jobs at most, however many others there are, and they do not count for the 100 of the action", async () => {
  const start =
    (count: number): Follow =>
    ({ later }) => {
      for (let index = 0; index < count; index += 1) {
        later(tell.definition, {});
      }
    };
  const both = [happenedTo(first), happenedTo(second)];
  const of100 = (ctx: ActionContext) => start(100)({ later: ctx.later } as Parameters<Follow>[0]);
  const app = followedBy({ "note.updated": [start(6), start(6)] }, { happened: both, code: of100 });
  assert.equal((await app.run("note.odd", {})).ok, true);
  assert.equal(app.data.jobs.length, 124);

  const eleven = followedBy({ "note.updated": [start(1), start(11)] }, { happened: both });
  assert.equal(codeOf(await eleven.run("note.odd", {})), "action.failed");
  const of101 = (ctx: ActionContext) => {
    of100(ctx);
    ctx.later(tell.definition, {});
  };
  const more = followedBy({ "note.updated": start(1) }, { happened: both, code: of101 });
  assert.equal(codeOf(await more.run("note.odd", {})), "action.failed");
  assert.deepEqual([eleven.data.jobs, eleven.data.saved, more.data.jobs], [[], [], []]);

  const many = Array.from({ length: 1_001 }, () => happenedTo(first));
  const tooMany = followedBy({ "note.updated": start(10) }, { happened: many });
  assert.equal(codeOf(await tooMany.run("note.odd", {})), "action.failed");
  const enough = followedBy({ "note.updated": start(10) }, { happened: many.slice(1) });
  assert.equal((await enough.run("note.odd", {})).ok, true);
  assert.equal(enough.data.jobs.length, 10_000);
});

test("(S) if what follows throws, waits or catches a refusal, nothing is saved, and the report names the event and the file", async () => {
  const late: (() => void)[] = [];
  const cases: readonly (readonly [string, Follow, RegExp])[] = [
    ["throws", () => assert.fail("s3cret"), /s3cret/u],
    ["throws a text", () => Promise.reject.call(null as never, "s3cret"), /./u],
    ["gives a promise", (async () => assert.fail("nobody hears this")) as Follow, /gave a promise/u],
    [
      "catches",
      ({ later }) => {
        try {
          later(tell.definition, { wrong: 1 } as never);
        } catch {}
      },
      /gets a wrong input/u,
    ],
  ];
  for (const [name, follow, message] of cases) {
    const app = followedBy({ "note.updated": follow }, { happened: [happenedTo(first)] });
    const answer = await app.run("note.odd", {});
    assert.equal(codeOf(answer), "action.failed", name);
    assert.doesNotMatch(JSON.stringify(answer), /s3cret|follow\.ts/u, name);
    assert.deepEqual([app.data.jobs, app.data.saved], [[], []], name);
    const [{ error, known } = assert.fail(name)] = app.reports;
    assert.match((error as Error).message, message, name);
    assert.match(known?.what ?? "", /jobs\/follow\.ts that follows note\.updated/u, name);
  }
  const keeps: Follow = ({ later }) => late.push(() => later(tell.definition, {}));
  await followedBy({ "note.updated": keeps }, { happened: [happenedTo(first)] }).run("note.odd", {});
  assert.throws(() => late[0]?.(), /This event is over/u);
});

test("a second try of the transaction runs it again, and each job is there once", async () => {
  let runs = 0;
  const follow: Follow = ({ later }) => {
    runs += 1;
    later(tell.definition, {});
  };
  const app = followedBy({ "note.updated": follow }, { happened: [happenedTo(first)], collisions: 2 });
  assert.equal((await app.run("note.odd", {})).ok, true);
  assert.deepEqual([runs, app.data.jobs.length], [3, 1]);
});

test("(S) the record of the change is not looked up, and any other one is, with the rights of whoever asked", async () => {
  const start =
    (job: typeof robot, record?: string): Follow =>
    ({ event, later }) =>
      later(job.definition, { note: record ?? event.record } as never);
  const elsewhere = happenedTo(first, "note.sent", { isOfChange: false, by: "note.odd" });
  /** Whose rights counted, and what the caller hears. Only a role may read a record here, and Ana may not. */
  const outcomeOf = async (follow: Follow, happened: Happened, action: object, owner = "app") => {
    const readers: string[] = [];
    const holds: AppOptions["holds"] = ({ readers: all }) => {
      readers.push(...all.map(({ kind }) => kind));
      return all.every(({ kind }) => kind === "system");
    };
    const app = followedBy({ [happened.name]: follow }, { happened: [happened], action, holds, owner });
    const answer = await app.run("note.odd", {});
    return [readers, answer.ok ? "saved" : answer.code, app.data.jobs.length];
  };
  for (const action of [{}, { runsAs: "robot" }]) {
    assert.deepEqual(await outcomeOf(start(robot), happenedTo(first), action), [[], "saved", 1]);
    // An ID that the code has from somewhere else.
    const hidden = [["member"], "data.not_found", 0];
    assert.deepEqual(await outcomeOf(start(robot, second), happenedTo(first), action), hidden);
    assert.deepEqual(await outcomeOf(start(robot), elsewhere, action), hidden);
    // The field of the job says asRole.
    assert.deepEqual(await outcomeOf(start(trusting), elsewhere, action), [["system"], "saved", 1]);
  }
  // For the code of a plugin, the plugin itself has to be allowed to read it too.
  const both = [["member", "system"], "data.not_found", 0];
  assert.deepEqual(await outcomeOf(start(ofDiary, second), happenedTo(first), {}, "diary"), both);
});

test("(S) in a route with a role and nobody signed in, that role has to be able to read another record", async () => {
  const route = { kind: "system", role: "robot" } as const;
  const elsewhere = happenedTo(first, "note.sent", { isOfChange: false, by: "note.odd" });
  for (const mayRead of [true, false]) {
    const readers: unknown[] = [];
    const app = followedBy(
      { "note.sent": ({ event, later }) => later(robot.definition, { note: event.record } as never) },
      {
        happened: [elsewhere],
        more: { principalsOf: async () => [{ kind: "system", roles: ["writer"] }] },
        holds: (record) => {
          readers.push(record.readers);
          return mayRead;
        },
      },
    );
    const request = { workspaceId: "A", asker: route, action: "note.odd", input: {}, cause: "request" } as const;
    const answer = await app.runner.runAction(request);
    assert.equal(answer.ok ? undefined : answer.code, mayRead ? undefined : "data.not_found");
    assert.deepEqual([readers, app.data.jobs.length], [[[{ kind: "system", roles: ["writer"] }]], mayRead ? 1 : 0]);
  }
});

test("a job that starts itself once more through what follows its change hands nothing on, so both count", async () => {
  const again = knownJob("note.odd");
  const follow: Follow = ({ later }) => later(again.definition, {});
  const chainsAfter = async (follows: Readonly<Record<string, Follow>>) => {
    const code = (ctx: ActionContext) => ctx.later(again.definition, {});
    const app = followedBy(follows, { happened: [happenedTo(first)], code, jobs: [again] });
    app.data.running.add("j1 t1");
    const job = { id: "j1", token: "t1", request: "r1", chain: { "note.odd": 5 }, startedBy: { asker: ana } };
    const request = { workspaceId: "A", asker: ana, action: "note.odd", input: {}, cause: "job", job } as const;
    assert.equal((await app.runner.runAction(request)).ok, true);
    return app.data.jobs.map(({ chain }) => chain?.["note.odd"]);
  };
  assert.deepEqual(await chainsAfter({}), [5], "alone, it hands on the rest of its work");
  assert.deepEqual(await chainsAfter({ "note.updated": follow }), [6, 6]);
});

test("(S) where nobody is signed in, only a job with a role can follow", async () => {
  const route = { kind: "system", role: "robot" } as const;
  for (const [job, expected] of [
    [tell, "action.failed"],
    [robot, undefined],
  ] as const) {
    const follow: Follow = ({ event, later }) =>
      later(job.definition, (job === robot ? { note: event.record } : {}) as never);
    const principalsOf = async () => [{ kind: "system", roles: ["writer"] }] as const;
    const app = followedBy({ "note.updated": follow }, { happened: [happenedTo(first)], more: { principalsOf } });
    const request = { workspaceId: "A", asker: route, action: "note.odd", input: {}, cause: "request" } as const;
    const answer = await app.runner.runAction(request);
    assert.equal(answer.ok ? undefined : answer.code, expected);
    const codes = app.reports.map(({ error }) => (error as { readonly code?: string }).code);
    assert.deepEqual(codes, expected === undefined ? [] : ["job.needs_role"]);
  }
});
