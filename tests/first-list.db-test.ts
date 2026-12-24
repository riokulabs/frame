// Two people ask for the same list, and each gets only their own: saved by an action and found again, through `actions`,
// `access`, `data` and `database` together.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { makeCatalog, makeRunner } from "@unpublished/actions";
import { makeFinder, makeRecordStore } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { allow, defineRole } from "@unpublished/sdk";
import { openFor } from "./support/database.ts";

const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
const [acme, birch] = [uuid("aa"), uuid("bb")];
const [ana, eva, tom] = [uuid("a1"), uuid("e1"), uuid("f1")];
const now = "2026-12-23T10:00:00.123Z";

const field = (name: string) =>
  ({ owner: "app", id: `fld_${name}`, name, type: "string", max: 20, required: true, unique: false }) as const;
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    {
      ...{ owner: "app", id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", mode: "normal" },
      ...{ extendable: true, indexes: [], pointedAtBy: [], fields: [field("title"), field("team")] },
    },
  ],
};
/** Who has it saves tickets for every team, and reads those of one. */
const roleOf = (team: string) =>
  defineRole(team, {
    grants: [allow("ticket.create"), allow("ticket.read", { where: ({ record }) => record.team.eq(team) })],
  });
/** Ana is in the red team and Eva in the blue one, in both workspaces. Tom has no role. */
const teams: Readonly<Record<string, string>> = { [ana]: "red", [eva]: "blue" };
const askerFor = (member: string): Asker => ({ kind: "member", member });
const bearersFor = (member: string): Principal[] => {
  const { [member]: team } = teams;
  return team === undefined ? [] : [{ kind: "member", member, roles: [team] }];
};

/** With five tickets in Acme and one in Birch, which the action has saved. */
async function desk(t: TestContext) {
  const { database, tables } = await openFor(t, model);
  const made = makeCatalog(model, []);
  assert.ok(made.ok, JSON.stringify(made));
  const { actions } = made;
  const read = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: ["red", "blue"].map((team) => ({ file: `access/${team}.ts`, name: team, value: roleOf(team) })),
  });
  assert.ok(read.ok, JSON.stringify(read));
  const { access } = read;
  const outcome = makeRunner({
    ...{ actions, model, access, plugins: [], hooks: [], run: new Map() },
    principalsOf: async (_at, asker) => ("member" in asker && asker.member ? bearersFor(asker.member) : []),
    data: makeRecordStore(database, { model, tables, access, catalog: actions.catalog }),
    contextOf: () => ({ settings: { get: () => assert.fail() }, use: () => assert.fail() }),
    report: ({ error }) => assert.fail(String(error)),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { runner } = outcome;
  for (const [workspaceId, title, team] of [
    [acme, "Door", "red"],
    [acme, "Printer", "blue"],
    [acme, "Lamp", "red"],
    [acme, "Phone", "blue"],
    [acme, "Window", "red"],
    [birch, "Roof", "red"],
  ] as const) {
    const asker = askerFor(ana);
    const answer = await runner.runAction({
      ...{ workspaceId, asker, cause: "request", action: "ticket.create", input: { title, team } },
    });
    assert.ok(answer.ok, JSON.stringify(answer));
  }
  const finder = makeFinder({ model, tables, access });
  return async (member: string, more: object = {}, workspaceId = acme) => {
    const asking = { asker: askerFor(member), bearers: bearersFor(member), now, zone: "UTC" };
    const page = await finder.find(database, workspaceId, { from: "ticket", ...more }, asking);
    assert.equal(page.more, false);
    return page.records.map(({ title }) => title).sort();
  };
}
const [ofRed, ofBlue] = [
  ["Door", "Lamp", "Window"],
  ["Phone", "Printer"],
];

test("each person gets the tickets of their own team, and only those of the workspace that is asked", async (t) => {
  const titles = await desk(t);
  assert.deepEqual(await titles(ana), ofRed);
  assert.deepEqual(await titles(eva), ofBlue);
  assert.deepEqual(await titles(ana, {}, birch), ["Roof"]);
  assert.deepEqual(await titles(eva, {}, birch), []);
  await assert.rejects(titles(tom), { code: "access.denied" });
});

test("(S) a filter that names the other team gives an empty list, as for a team that nobody has", async (t) => {
  const titles = await desk(t);
  const of = (value: string) => ({ where: { field: "team", op: "eq", value } });
  assert.deepEqual(await titles(ana, of("red")), ofRed);
  assert.deepEqual(await titles(ana, of("blue")), []);
  assert.deepEqual(await titles(ana, of("green")), []);
});

test("(S) two people who ask 50 times at the same moment, over the same connections, each get only their own", async (t) => {
  const titles = await desk(t);
  const lists = await Promise.all(Array.from({ length: 100 }, (_, index) => titles(index % 2 === 0 ? ana : eva)));
  assert.deepEqual(lists, Array.from({ length: 50 }, () => [ofRed, ofBlue]).flat());
});
