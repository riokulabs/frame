// Work at fixed times: its definition and each mistake in one, its times as the database asks for them, and what a worker does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { every, job } from "@unpublished/contracts";
import { makeJobs, nextOf, type ScheduleWork, scheduleTimes } from "@unpublished/jobs";
import { MemoryJobs, working } from "./support/memory-jobs.ts";

const model = { format: 1, hash: "", collections: [], core: [] } as const;
const run = () => {};
const good = { runsAs: "robot", run };
const ofApp = (...definitions: unknown[]) => ({ owner: "app", definitions });
const at = (text: string) => Date.parse(`2026-${text.replace(" ", "T")}:00Z`);
const shown = (moment: number) => new Date(moment).toISOString().slice(5, 16).replace("T", " ");

test("work at fixed times is a job with its times and zone as one text, in whatever order they are written", () => {
  const made = makeJobs(model, [
    ofApp(
      every("day at 08:00", "invoice.findLate", good),
      every(["monday at 08:00", "15 minutes"], "invoice.count", {
        ...good,
        zone: "Europe/Berlin",
        writes: ["invoice"],
      }),
      every(["15 minutes", "monday at 08:00"], "invoice.sum", { ...good, zone: "Europe/Berlin" }),
    ),
  ]);
  assert.ok(made.ok, JSON.stringify(made));
  const says = [...made.jobs.values()].map(({ schedule }) => schedule?.says);
  const two = '{"times":["15 minutes","monday at 08:00"],"zone":"Europe/Berlin"}';
  assert.deepEqual(says, ['{"times":["day at 08:00"],"zone":"UTC"}', two, two]);
  assert.deepEqual(nextOf(two, at("03-29 23:50"), 2), {
    zone: "Europe/Berlin",
    next: ["2026-03-30 02:00", "2026-03-30 02:15"],
  });
});

test("(S) each mistake in work at fixed times is named in one run, with what is possible in its place", () => {
  const gaps = ["day at 08:00"];
  gaps[2] = "monday at 08:00";
  const others = { input: {}, upTo: 5 };
  const definitions = [
    every("day at 08:00", "invoice.a", { run } as never),
    every("day at 08:00", "invoice.b", { ...good, ...others } as never),
    every(["day at 8", "7 minutes", "day at 08:00", "day at 08:00"], "invoice.c", { ...good, zone: "+02:00" }),
    every(gaps, "invoice.d", good),
    every(undefined as never, "invoice.e", good),
    every("day at 08:00", "invoice.f", good),
    job("invoice.f", { run }),
  ];
  const made = makeJobs(model, [ofApp(...definitions)]);
  assert.ok(!made.ok);
  assert.deepEqual(
    made.problems.map(({ code, where }) => [code.replace("job.", ""), ...where]),
    [
      ["invalid_definition", "app: invoice.a: runsAs"],
      ["invalid_definition", "app: invoice.b: input"],
      ["invalid_definition", "app: invoice.b: upTo"],
      ["invalid_schedule", "app: invoice.c: times[0]"],
      ["invalid_schedule", "app: invoice.c: times[1]"],
      ["invalid_schedule", "app: invoice.c: times[3]"],
      ["invalid_schedule", "app: invoice.c: zone"],
      ["invalid_schedule", "app: invoice.d: times[1]"],
      ["invalid_schedule", "app: invoice.e: times"],
      ["duplicate_name", "app: invoice.f: name", "app: invoice.f: name"],
    ].toSorted((one, other) => ((one[1] ?? "") < (other[1] ?? "") ? -1 : 0)),
  );
  const [, , , wrong] = made.problems;
  assert.match(String(wrong?.message), /times\[0\] is "day at 8", which .*\.$/u);
  assert.match(String(wrong?.fix), /two digits, a colon and two digits/u);

  const plugin = {
    owner: "csat",
    package: "@acme/csat",
    definitions: [every("day at 08:00", "csat.survey.send", good)],
  };
  const ofPlugin = makeJobs(model, [plugin]);
  assert.ok(!ofPlugin.ok);
  assert.match(ofPlugin.problems.map(({ message }) => message).join(), /not possible in a plugin yet/u);
});

test("a time of a day is not on the date of the latest one, in the zone of the schedule, and an interval knows no date", () => {
  const says = (times: string[], zone = "UTC") => JSON.stringify({ times, zone });
  const table = [
    [says(["day at 18:00"]), "03-02 09:00", undefined, "03-02 18:00"],
    [says(["day at 18:00"]), "03-02 09:00", "03-02 08:00", "03-03 18:00"],
    // In Auckland, thirteen hours ahead, it is 3 March already when it is 11:30 on the 2nd in UTC.
    [says(["day at 18:00"], "Pacific/Auckland"), "03-02 12:00", "03-02 10:30", "03-03 05:00"],
    [says(["day at 18:00"], "Pacific/Auckland"), "03-02 12:00", "03-02 11:30", "03-04 05:00"],
    [says(["day at 18:00", "6 hours"]), "03-02 09:00", "03-02 08:00", "03-02 12:00"],
    [says(["month on 2 at 18:00"]), "03-02 09:00", "03-02 08:00", "04-02 18:00"],
  ] as const;
  for (const [text, now, latest, next] of table) {
    const found = scheduleTimes.firstAfter(text, at(now), latest === undefined ? undefined : at(latest));
    assert.equal(shown(found), next, `${text} ${latest}`);
  }
});

/** What a worker asks of the database for work at fixed times. */
function heard(more: Partial<ScheduleWork> = {}) {
  const asked = { plans: 0, looks: 0 };
  const schedules: ScheduleWork = {
    hasAny: true,
    decide: async () => {
      asked.plans += 1;
    },
    makeRuns: async () => {
      asked.looks += 1;
      return { made: 0, isMore: asked.looks === 1 };
    },
    removeOld: async () => 0,
    ...more,
  };
  return { schedules, asked };
}

test("a worker compares its plan every 15 seconds, makes what is due every second, and does neither after a stop", async (t) => {
  const { schedules, asked } = heard();
  const { pass, worker } = await working(t, new MemoryJobs(), { schedules, run });
  await pass(61_000);
  assert.equal(asked.plans, 5);
  assert.ok(asked.looks >= 60 && asked.looks <= 63, `${asked.looks}`); // At once again if there may be more.
  await worker.stop();
  const before = { ...asked };
  await pass(20_000);
  assert.deepEqual(asked, before);
});

test("an app without work at fixed times still says so, one without any job looks for none, and one without places does nothing", async (t) => {
  let removed = 0;
  const none = heard({
    hasAny: false,
    removeOld: async () => {
      removed += 1;
      return 0;
    },
  });
  const store = new MemoryJobs();
  let asked = 0;
  store.nextWorkspace = async () => {
    asked += 1;
    return undefined;
  };
  const { pass, made } = await working(t, store, { schedules: none.schedules, jobs: new Map(), run });
  await pass(16_000);
  assert.deepEqual([none.asked.plans, none.asked.looks, asked, removed], [2, 0, 0, 1]);
  const idle = heard();
  made({ schedules: idle.schedules, places: 0 }).start();
  await pass(16_000);
  assert.deepEqual(idle.asked, { plans: 0, looks: 0 });
});
