// The order of a list, and the index that it reads (RFC 27 rules 16 to 18 and 22, RFC 17 rule 16).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Session, stored } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import {
  acme,
  app,
  birch,
  collection,
  desk,
  free,
  idOf,
  member,
  numbersOf,
  readsOf,
  sendingBy,
} from "./support/desk.ts";

const field = (name: string, type: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type, ...free, ...rest }) as Field;
/** Always has a value. */
const number = { ...app("fld_number"), name: "number", type: "number" } as Field;
const state = (id: string, name: string) => ({ id, name, category: "active", effects: [] });
const by = (name: string) => [{ field: app(`fld_${name}`) }];
const names = ["number", "priority", "status", "due", "weight", "shelf", "badge", "visit", "team"];
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    collection(
      "ticket",
      [
        number,
        // Neither goes by its letters.
        field("priority", "enum", { options: ["low", "normal", "high"] }),
        field("status", "state", {
          ...{ initial: app("st_open"), transitions: [] },
          states: [state("st_open", "opened"), state("st_wait", "waiting"), state("st_done", "closed")],
        }),
        ...[field("due", "datetime"), field("weight", "integer", { required: true }), field("shelf", "integer")],
        ...[field("badge", "integer", { unique: true }), field("visit", "zonedDatetime")],
        field("team", "relation", { target: app("col_team"), global: false, onDelete: "unlink" }),
      ],
      [by("weight"), by("shelf"), by("due"), [{ system: "updatedAt" }]],
    ),
    collection("team", [number, field("rank", "integer")]),
  ],
};
const everything = [readsOf("ticket", names), readsOf("team", ["number", "rank"])];
const asker = [member("agent")];

/** Tickets with these columns, numbered from 1, and what every ticket needs. */
const small = (...tickets: readonly object[]) =>
  tickets.map((columns, index) => [index + 1, { number: index + 1, weight: 0, ...columns }] as const);
const deskFor = (t: TestContext, grants = everything, foreignKeys = true) =>
  desk(t, { agent: grants }, { model, foreignKeys });

/** Of ten tickets, three are high, three normal and four low. Every third one has no due date, badge or shelf. */
function ticket(number: number): Readonly<Record<string, unknown>> {
  const isThird = number % 3 === 0;
  return {
    ...{
      number,
      weight: number % 4,
      priority: ["high", "high", "high", "normal", "normal", "normal"][number % 10] ?? "low",
    },
    ...{ due: isThird ? null : `2026-01-0${1 + (number % 7)} 08:00:00`, shelf: isThird ? null : number % 5000 },
    badge: isThird ? null : 1_000_000 - number,
  };
}
async function fill(session: Session, count: number) {
  const always = { workspace_id: session.workspaceId, version: 1, edit_version: 1, status: "st_open" };
  const moment = (number: number) => `2026-02-01 00:00:${String(number % 60).padStart(2, "0")}`;
  for (let from = 1; from <= count; from += 4000) {
    const rows = Array.from({ length: Math.min(4000, count - from + 1) }, (_, index) => {
      const number = from + index;
      const times = { created_at: moment(number), updated_at: moment(number) };
      return { id: idOf(number), ...always, ...times, ...ticket(number) };
    });
    await session.run(session.build.insertInto("ticket").values(rows));
  }
}

test(`${engine}: RFC 27 rules 16, 17 and 22: lists of 1,000 tickets, and their plans among 100,000`, async (t) => {
  const { database, find, planOf, renewStatistics } = await deskFor(t);
  await database.transaction(birch, (session) => fill(session, 1000));
  await database.transaction(acme, (session) => fill(session, 100_000));
  await renewStatistics("ticket");
  const list = async (sort: string[], rest: object = {}) =>
    numbersOf((await find(asker, { select: ["number"], sort, limit: 20, ...rest }, { workspace: birch })).records);

  await t.test("three fields, up and down", async () => {
    assert.deepEqual(await list(["-priority", "due", "-weight"]), [
      ...[951, 891, 831, 771, 711, 651, 591, 531, 471, 411, 351, 291, 231, 171, 111, 51],
      ...[990, 942, 930, 882],
    ]);
    assert.deepEqual(await list(["priority", "-due", "weight"]), [
      ...[76, 188, 328, 356, 496, 608, 748, 776, 916],
      ...[97, 209, 349, 377, 517, 629, 769, 797, 937],
      ...[118, 146],
    ]);
  });

  await t.test("pages by number hold every ticket once, also where the empty values begin or end", async () => {
    for (const sort of [["due"], ["-due"], ["badge"], ["-badge", "weight"]]) {
      const pages = [0, 200, 400, 600, 800].map((offset) => list(sort, { limit: 200, offset }));
      const all = (await Promise.all(pages)).flat();
      assert.equal(new Set(all).size, 1000, sort.join());
      const empty = all.map((number) => number % 3 === 0);
      const isUp = !sort[0]?.startsWith("-");
      assert.deepEqual([empty.indexOf(true), empty.lastIndexOf(true)], isUp ? [0, 332] : [667, 999], sort.join());
    }
  });

  /** The plans of what is sent for the first page. */
  const plans = (sort: string[]) =>
    database.read(acme, async (session) => {
      const sent: Promise<string>[] = [];
      const rows: Session["rows"] = (query, shape) => {
        sent.push(planOf(acme, query));
        return session.rows(query, shape);
      };
      await find(asker, { select: ["number"], sort, limit: 20 }, { at: sendingBy(session, rows) });
      return Promise.all(sent);
    });
  await t.test("the first page among 100,000 reads the index and sorts nothing", async () => {
    for (const name of ["id", "number", "badge", "updatedAt", "weight", "shelf"]) {
      for (const sort of [[name], [`-${name}`]]) {
        const found = await plans(sort);
        // A shelf or a badge that is not empty fills the page going down, and an empty one going up.
        assert.equal(found.length, 1, sort.join());
        assert.doesNotMatch(found.join(), /Sort|filesort/, sort.join());
      }
    }
    // Without it, nothing would show that the servers ever say so.
    assert.match((await plans(["version"])).join(), /Sort|filesort/);
  });
});

test(`${engine}: RFC 27 rules 17 and 22: the second half is read only for the rest of a page`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  await saveIn(acme, small({ badge: 7 }, { shelf: 2 }, { badge: 5, shelf: 1 }, {}, { badge: 6, shelf: 2 }));
  const list = async (sort: string[], rest: object = {}) => {
    const { records, more } = await find(asker, { sort, ...rest });
    return [...numbersOf(records), more];
  };
  assert.deepEqual(await list(["shelf"]), [1, 4, 3, 2, 5, false]);
  assert.deepEqual(await list(["-shelf"]), [5, 2, 3, 4, 1, false]);
  assert.deepEqual(await list(["badge"]), [2, 4, 3, 5, 1, false]);
  assert.deepEqual(await list(["-badge"]), [1, 5, 3, 4, 2, false]);
  // Among those without a badge, the next field decides.
  assert.deepEqual(await list(["badge", "-shelf"]), [2, 4, 3, 5, 1, false]);
  assert.deepEqual(await list(["badge", "shelf"]), [4, 2, 3, 5, 1, false]);
  assert.deepEqual(await list(["badge"], { limit: 2 }), [2, 4, true]);
  assert.deepEqual(await list(["badge"], { limit: 3 }), [2, 4, 3, true]);
  assert.deepEqual(await list(["badge"], { limit: 2, offset: 1 }), [4, 3, true]);
  assert.deepEqual(await list(["badge"], { limit: 2, offset: 3 }), [5, 1, false]);
  assert.deepEqual(await list(["shelf", "-id", "badge"]), [4, 1, 3, 5, 2, false]);
});

test(`${engine}: RFC 27 rule 18: an enum and a state go by the schema, and unknown ones come last`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  await saveIn(acme, [
    ...small(
      ...[
        { priority: "high", status: "st_done" },
        { priority: "a new one", status: "st_a_new_one" },
      ],
      ...[{ priority: "low", status: "st_wait" }, { priority: "normal" }, {}],
    ),
  ]);
  const list = async (name: string, sort: string[]) => {
    const { records } = await find(asker, { select: [name], sort });
    return records.map((record) => record[name]);
  };
  assert.deepEqual(await list("priority", ["priority"]), [null, "low", "normal", "high", "a new one"]);
  assert.deepEqual(await list("priority", ["-priority"]), ["a new one", "high", "normal", "low", null]);
  assert.deepEqual(await list("status", ["status"]), ["opened", "opened", "waiting", "closed", "st_a_new_one"]);
  assert.deepEqual(await list("status", ["-status"]), ["st_a_new_one", "closed", "waiting", "opened", "opened"]);
});

test(`${engine}: RFC 27 rule 8: a moment with its zone goes by the moment`, async (t) => {
  const { find, saveIn } = await deskFor(t);
  const visit = (local: string, zone: string, moment: string) => ({
    visit_local: stored("localDatetime", local),
    ...{ visit_zone: zone, visit_utc: stored("datetime", moment) },
  });
  await saveIn(acme, [
    ...small(
      visit("2026-05-01T12:00:00", "America/New_York", "2026-05-01T16:00:00Z"),
      visit("2026-05-01T14:00:00", "Europe/Berlin", "2026-05-01T12:00:00Z"),
    ),
  ]);
  assert.deepEqual(numbersOf((await find(asker, { sort: ["visit"] })).records), [2, 1]);
});

test(`${engine}: RFC 27 rule 17: a team that is hidden or gone counts as none (S)`, async (t) => {
  const teams = [
    [11, { number: 9, rank: 1 }],
    [12, { number: 1, rank: 1 }],
    [13, { number: 5, rank: 2 }],
  ] as const;
  const team = (number: number) => ({ team_id: idOf(number) });
  const tickets = small(team(11), team(12), team(13), {}, team(99));
  const some = readsOf("team", ["number", "rank"], (record) => record.rank?.eq(2 as never));
  for (const [grants, up] of [
    [
      [readsOf("ticket", names), some],
      [1, 2, 4, 5, 3],
    ],
    [everything, [4, 5, 2, 3, 1]],
  ] as const) {
    const { find, saveIn } = await deskFor(t, [...grants], false);
    await saveIn(acme, teams, "team");
    // A team of another workspace is none either.
    await saveIn(birch, [[99, { number: 3, rank: 2 }]], "team");
    await saveIn(acme, tickets);
    assert.deepEqual(numbersOf((await find(asker, { sort: ["team.number"] })).records), up);
    assert.deepEqual(numbersOf((await find(asker, { sort: ["-team.number"] })).records), up.toReversed());
    assert.deepEqual(
      numbersOf((await find(asker, { sort: ["team.number", "team.rank", "-id"] })).records).slice(-1),
      up.slice(-1),
    );
  }
});

test(`${engine}: RFC 27 rule 13: nobody sorts by a field that is hidden on some tickets (S)`, async (t) => {
  const some = readsOf("ticket", ["shelf"], (record) => record.weight?.eq(1 as never));
  const { find, saveIn } = await deskFor(t, [readsOf("ticket", ["number", "weight"]), some]);
  await saveIn(acme, small({ weight: 1, shelf: 4 }));
  assert.equal((await find(asker, { select: ["shelf"] })).records[0]?.shelf, 4);
  for (const sort of [["shelf"], ["weight", "-shelf"]]) {
    await assert.rejects(find(asker, { sort }), { code: "access.field_not_readable", fields: ["shelf"] });
  }
});
