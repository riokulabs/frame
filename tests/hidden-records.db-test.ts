// (S) Nobody hears more about a hidden record than about none, through `actions` and `data` on a server (RFC 23 rules 11
// to 13, 15 and 43).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { makeCatalog, makeRunner, type RunnerOptions } from "@unpublished/actions";
import { makeRecordStore } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { allow, defineAction, defineRole, id, type RuleFunction, state, target } from "@unpublished/sdk";
import { openFor } from "./support/database.ts";

const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
const [acme, birch, nobodys] = [uuid("aa"), uuid("bb"), uuid("ff")];
const [ana, eva] = [uuid("a1"), uuid("e1")].map((member) => ({ kind: "member", member }) as const) as [Asker, Asker];

const own = (name: string) => ({ owner: "app", id: `fld_${name}`, name });
const [open, closed] = [
  { id: "st_open", name: "open", category: "active", effects: [] },
  { id: "st_closed", name: "closed", category: "done", effects: [] },
] as const;
const text = (name: string) => ({ ...own(name), type: "string", max: 20, required: false, unique: false }) as const;
const collection = (name: string, fields: Model["collections"][number]["fields"]) => ({
  ...({ owner: "app", id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", mode: "normal" } as const),
  ...{ extendable: true, indexes: [], pointedAtBy: [], fields },
});
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    collection("ticket", [
      ...[text("title"), text("team")],
      {
        ...own("status"),
        type: "state",
        states: [open, closed],
        initial: { owner: "app", id: open.id },
        transitions: [],
      },
    ]),
    collection("report", [text("title")]),
  ],
};

let runs = 0;
const least = { summary: "Test", risk: "low" } as const;
const run = async () => {
  runs += 1;
  return {};
};
const [ticket, status] = [id("ticket"), state("ticket.status")];
const robots = id("ticket", { asRole: true, required: true });
const link = defineAction("ticket.link", {
  ...{ ...least, output: {}, run },
  input: { ticket: target("ticket"), other: ticket, third: ticket },
});
const asRobot = defineAction("ticket.robot", {
  ...{ ...least, output: {}, run, runsAs: "robot" },
  input: { own: ticket, role: id("ticket", { asRole: true }) },
});
/** The role `robot` reads the ticket, and tells its ID and its state, and the ID of a report. */
const tell = defineAction("ticket.tell", {
  ...{ ...least, runsAs: "robot", input: { role: robots, report: id("report", { asRole: true }) } },
  output: { ticket, status, report: id("report") },
  async run(ctx, { role, report }) {
    const record = await ctx.data("ticket").get(role);
    return { ticket: role, status: record["status"], ...(report && { report }) } as never;
  },
});
const definitions = [link, asRobot, tell];

const ofTeam: RuleFunction = ({ record }) => record.team.eq("support");
const ofSupport = allow("ticket.read", { where: ofTeam });
const may = ["ticket.create", ...definitions.map(({ name }) => name)].map((right) => allow(right));
const all = ["ticket.read", "report.read", "report.create"].map((right) => allow(right));
const roles = {
  agent: [...may, ofSupport],
  "without-status": [...may, allow("ticket.read", { where: ofTeam, fields: ["title"] })],
  // May do the same, and read nothing.
  blind: may,
  chief: [...may, ...all],
  robot: all,
};
type Role = keyof typeof roles;
const member = (...names: Role[]): Principal => ({ kind: "member", member: uuid("a1"), roles: names });

/** Eva makes the records. She may read all, and Ana only the tickets of the team support. */
type Actions = RunnerOptions["actions"];
async function deskOf(t: TestContext, changed: (actions: Actions) => Actions = (actions) => actions) {
  const { database, tables, rowsIn } = await openFor(t, model);
  const made = makeCatalog(model, [{ owner: "app", definitions }]);
  assert.ok(made.ok, JSON.stringify(made));
  const actions = changed(made.actions);
  const read = makeAccess({
    ...{ model, catalog: actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(read.ok, JSON.stringify(read));
  const { access } = read;
  /** What is sent outside a transaction. */
  const counted = { sent: 0 };
  const counting: typeof database = {
    ...database,
    read: (workspace, work) =>
      database.read(workspace, (session) =>
        work({
          ...session,
          rows: (query, shape) => {
            counted.sent += 1;
            return session.rows(query, shape);
          },
        }),
      ),
  };
  const data = makeRecordStore(counting, { model, tables, access, catalog: actions.catalog });
  /** What Ana is at each look, the last one for all others, and what happens between the first look and the transaction. */
  const turn: { bearers: Principal[][]; between: () => Promise<unknown> } = {
    ...{ bearers: [[member("agent")]], between: async () => undefined },
  };
  const outcome = makeRunner({
    ...{ actions, model, access, plugins: [], hooks: [] },
    run: new Map(definitions.map((one) => [one.name, one.run])),
    data: {
      ...data,
      attempt: async (workspaceId, work, signal) => {
        await turn.between();
        return data.attempt(workspaceId, work, signal);
      },
    },
    principalsOf: async (_, asker) => {
      if ("member" in asker && asker.member === uuid("e1")) {
        return [{ kind: "member", member: uuid("e1"), roles: ["chief"] }];
      }
      return (turn.bearers.length > 1 ? turn.bearers.shift() : turn.bearers[0]) ?? [];
    },
    contextOf: () => ({ settings: { get: () => assert.fail() }, use: () => assert.fail() }),
    report: ({ error }) => assert.fail(String(error)),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { runner } = outcome;
  const ask = (action: string, input: object, asker = ana, workspaceId = acme) =>
    runner.runAction({ workspaceId, asker, cause: "request", action, input });
  const make = async (name: string, values: object, workspaceId = acme) => {
    const answer = await ask(`${name}.create`, { title: "marked", ...values }, eva, workspaceId);
    assert.ok(answer.ok, JSON.stringify(answer));
    return String(Object(answer.output).id);
  };
  const add = (team: string, workspaceId = acme) => make("ticket", { team }, workspaceId);
  const change = (record: string, team?: string) =>
    database.transaction(acme, async ({ build, run: send }) => {
      const gone = build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", record);
      const moved = build.updateTable("ticket").set({ team }).where("workspace_id", "=", acme).where("id", "=", record);
      await send(team === undefined ? gone : moved);
      if (team === undefined) {
        const marked = build.updateTable("sys_record").set({ state: "deleted" });
        await send(marked.where("workspace_id", "=", acme).where("id", "=", record));
      }
    });
  runs = 0;
  return { ask, make, add, change, counted, turn, rowsIn };
}
type Desk = Awaited<ReturnType<typeof deskOf>>;

/** One for each reason why Ana hears nothing of a record. */
async function outOfReach({ make, add, change }: Desk): Promise<Readonly<Record<string, string>>> {
  const deleted = await add("support");
  await change(deleted);
  return {
    "a hidden one": await add("sales"),
    "a deleted one": deleted,
    "one that nobody has": nobodys,
    "one of another workspace": await add("support", birch),
    "one of another collection": await make("report", {}),
  };
}
const notFound = (fields: string[], places = fields) => ({
  ...{ ok: false, code: "data.not_found", message: `There is no such record: ${places.join(", ")}.`, fields },
  fix: "Check the ID, and whether you may see the record.",
});
const done = { ok: true, output: {}, hidden: false, repeated: false };

test("(S) rule 12: each record out of reach gives the same answer, after as many statements", async (t) => {
  const desk = await deskOf(t);
  const { ask, add, counted, rowsIn } = desk;
  const [seen, records] = [await add("support"), await outOfReach(desk)];
  const before = await rowsIn(acme);
  for (const [why, record] of Object.entries(records)) {
    for (const [input, fields] of [
      [{ ticket: record }, ["ticket"]],
      [{ ticket: seen, other: record }, ["other"]],
      [{ ticket: record, other: seen, third: record }, ["ticket", "third"]],
    ] as const) {
      counted.sent = 0;
      assert.deepEqual(await ask("ticket.link", input), notFound([...fields]), why);
      assert.equal(counted.sent, 1, why);
    }
  }
  assert.equal(runs, 0);
  assert.deepEqual(await ask("ticket.link", { ticket: seen, other: seen }), done);
  assert.equal(runs, 1);
  assert.deepEqual(await rowsIn(acme), before);
});

test("(S) rule 11: each entry of a list is a name, and the answer says its place", async (t) => {
  // No app can write a field for several yet, so its input goes in without the check that refuses a list.
  const desk = await deskOf(t, (actions) => ({
    ...actions,
    checkInput: (name, input) =>
      Array.isArray(Object(input).other)
        ? { ok: true, values: input as never, seen: undefined as never }
        : actions.checkInput(name, input),
    riskOf: () => ({ ok: true, level: "low", failed: false }),
  }));
  const { ask, add, counted } = desk;
  const [seen, records] = [await add("support"), await outOfReach(desk)];
  for (const [why, record] of Object.entries(records)) {
    counted.sent = 0;
    const answer = await ask("ticket.link", { ticket: seen, other: [record, seen, record] });
    assert.deepEqual(answer, notFound(["other"], ["other[0]", "other[2]"]), why);
    assert.equal(counted.sent, 1, why);
  }
  assert.equal(runs, 0);
  assert.deepEqual(await ask("ticket.link", { ticket: seen, other: [seen] }), done);
});

test("(S) rule 15: what is hidden, deleted or forbidden after the first look gives the same answer", async (t) => {
  const { ask, add, change, turn } = await deskOf(t);
  const seen = await add("support");
  const later: Readonly<Record<string, (record: string) => void>> = {
    hidden: (record) => {
      turn.between = () => change(record, "sales");
    },
    deleted: (record) => {
      turn.between = () => change(record);
    },
  };
  for (const [why, prepare] of Object.entries(later)) {
    for (const field of ["ticket", "other"]) {
      const record = await add("support");
      prepare(record);
      assert.deepEqual(await ask("ticket.link", { ticket: seen, [field]: record }), notFound([field]), why);
      turn.between = async () => undefined;
    }
  }
  turn.bearers = [[member("agent")], [member("blind")]];
  assert.deepEqual(await ask("ticket.link", { ticket: seen }), notFound(["ticket"]), "another role");
  assert.equal(runs, 0);
});

test("(S) rule 12: each of several readers has to be allowed", async (t) => {
  const { ask, add, turn } = await deskOf(t);
  const [seen, hidden] = [await add("support"), await add("sales")];
  turn.bearers = [[member("chief")]];
  assert.deepEqual(await ask("ticket.link", { ticket: hidden }), done);
  for (const bearers of [
    [member("chief"), member("agent")],
    [member("agent"), member("chief")],
  ]) {
    turn.bearers = [bearers];
    assert.deepEqual(await ask("ticket.link", { ticket: hidden }), notFound(["ticket"]));
    assert.deepEqual(await ask("ticket.link", { ticket: seen }), done);
  }
});

test("(S) rule 13: with runsAs, only a field with asRole is looked up with the role", async (t) => {
  const desk = await deskOf(t);
  const { ask, add } = desk;
  const [seen, hidden] = [await add("support"), await add("sales")];
  assert.deepEqual(await ask("ticket.robot", { own: seen, role: hidden }), done);
  const { "a hidden one": _, ...others } = await outOfReach(desk);
  for (const [why, record] of Object.entries(others)) {
    assert.deepEqual(await ask("ticket.robot", { own: seen, role: record }), notFound(["role"]), why);
  }
  assert.deepEqual(await ask("ticket.robot", { own: hidden, role: hidden }), notFound(["own"]));
});

test("(S) rule 43: what the role read is cut to what whoever asks may read", async (t) => {
  const { ask, make, add, turn } = await deskOf(t);
  const [seen, hidden, report] = [await add("support"), await add("sales"), await make("report", {})];
  const told = { ticket: seen, status: "open" };
  assert.deepEqual(await ask("ticket.tell", { role: seen }), { ...done, output: told });
  assert.deepEqual(await ask("ticket.tell", { role: hidden }), { ...done, hidden: true });
  // Ana may read no report at all.
  assert.deepEqual(await ask("ticket.tell", { role: seen, report }), { ...done, output: told, hidden: true });
  assert.deepEqual(await ask("ticket.tell", { role: hidden, report }), { ...done, hidden: true });
  turn.bearers = [[member("without-status")]];
  assert.deepEqual(await ask("ticket.tell", { role: seen }), { ...done, output: { ticket: seen }, hidden: true });
});

test("(S) rule 43: a new ticket out of the author's reach is saved, and the answer has nothing of it", async (t) => {
  const { ask, rowsIn } = await deskOf(t);
  const answer = await ask("ticket.create", { title: "marked", team: "sales" });
  assert.deepEqual(answer, { ...done, hidden: true });
  const { ticket: saved } = await rowsIn(acme);
  assert.deepEqual(
    saved?.map(({ title, team }) => [title, team]),
    [["marked", "sales"]],
  );
});
