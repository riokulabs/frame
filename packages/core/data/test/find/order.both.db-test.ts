// The order of a list, and the index that it reads (RFC 27 rules 16 to 18 and 22, RFC 17 rule 16).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Field, Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { acme, app, birch, collection, desk, free, idOf, member, numbersOf, readsOf } from "./support/desk.ts";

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
