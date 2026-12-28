// A desk where Ana reads only the tickets of one team, and Eva makes them.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import type { TestContext } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { makeCatalog, makeRunner, type RunnerOptions } from "@unpublished/actions";
import { makeRecordStore } from "@unpublished/data";
import type { Session } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { allow, defineAction, defineRole, id, type RuleFunction, state, target, text as words } from "@unpublished/sdk";
import { openFor } from "./database.ts";

export const uuid = (last: number | string) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
export const [acme, birch, nobodys] = [uuid("aa"), uuid("bb"), uuid("ff")];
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
        ...own("parent"),
        ...{ type: "relation", target: { owner: "app", id: "col_ticket" }, global: false, onDelete: "restrict" },
        ...{ required: false, unique: false },
      },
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

/** How often the code of an action ran, for the desk that was made last. */
export let runs = 0;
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
    const record = await ctx.data.ticket.get(role);
    return { ticket: role, status: record["status"], ...(report && { report }) } as never;
  },
});
/** Its code changes the ticket, and tells its ID and its state. */
const give = defineAction("ticket.give", {
  ...{ ...least, output: { ticket, status }, writes: ["ticket.team"] },
  input: { ticket: target("ticket"), other: ticket, team: words({ required: true }) },
  async run(ctx, { ticket: record, team }) {
    const { status: state } = await ctx.data.ticket.get(record);
    await ctx.data.ticket.update(record, { team });
    return { ticket: record, status: state } as never;
  },
});
const definitions = [link, asRobot, tell, give];

const ofTeam: RuleFunction = ({ record }) => record.team.eq("support");
const ofSupport = allow("ticket.read", { where: ofTeam });
const may = ["ticket.create", "ticket.update", ...definitions.map(({ name }) => name)].map((right) => allow(right));
const all = ["ticket.read", "report.read", "report.create"].map((right) => allow(right));
const roles = {
  agent: [...may, ofSupport],
  "without-status": [...may, allow("ticket.read", { where: ofTeam, fields: ["title"] })],
  // Gives a ticket only to sales.
  giver: [ofSupport, allow("ticket.give", { check: ({ record }) => record.team.eq("sales") })],
  // May do the same, and read nothing.
  blind: may,
  chief: [...may, ...all],
  robot: all,
};
type Role = keyof typeof roles;
export const member = (...names: Role[]): Principal => ({ kind: "member", member: uuid("a1"), roles: names });

/** Eva makes the records. She may read all, and Ana only the tickets of the team support. */
type Actions = RunnerOptions["actions"];
/** A before hook that does nothing. An action that has one looks for its records once more before its transaction begins. */
export const idle = { owner: "app", hook: { id: "app.idle", on: "ticket.link", at: "before", run() {} } } as const;
export async function deskOf(
  t: TestContext,
  changed: (actions: Actions) => Actions = (actions) => actions,
  hooks: RunnerOptions["hooks"] = [],
) {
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
  /** How often the server was asked for rows. */
  const counted = { sent: 0 };
  const countingIn = <S extends Pick<Session, "rows" | "prepared">>(session: S): S => ({
    ...session,
    prepared: (question) => {
      const ready = session.prepared(question);
      return {
        ...ready,
        rows: (index, given, shape) => {
          counted.sent += 1;
          return ready.rows(index, given, shape);
        },
      };
    },
    rows: (query, shape) => {
      counted.sent += 1;
      return session.rows(query, shape);
    },
  });
  const counting: typeof database = {
    ...database,
    read: (workspace, work) => database.read(workspace, (session) => work(countingIn(session))),
    transaction: (workspace, work, limits) =>
      database.transaction(workspace, (session) => work(countingIn(session)), limits),
  };
  const data = makeRecordStore(counting, { model, tables, access, catalog: actions.catalog });
  /**
   * What Ana is at each look, the last one for all others, and what happens between the first look and the transaction, or
   * right after a look inside of it.
   */
  const turn: { bearers: Principal[][]; between: () => Promise<unknown>; looked: () => Promise<unknown> } = {
    ...{ bearers: [[member("agent")]], between: async () => undefined, looked: async () => undefined },
  };
  /** As somebody else does it, while a request of Ana has its transaction open. */
  const outside = AsyncLocalStorage.snapshot();
  const outcome = makeRunner({
    ...{ actions, model, access, plugins: [], hooks },
    run: new Map(definitions.map((one) => [one.name, one.run])),
    data: {
      ...data,
      attempt: async (workspaceId, work, signal) => {
        await turn.between();
        const looking = (attempt: Parameters<typeof work>[0]) =>
          work({ ...attempt, missing: (named) => attempt.missing(named).finally(() => outside(turn.looked)) });
        return data.attempt(workspaceId, looking, signal);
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
export type Desk = Awaited<ReturnType<typeof deskOf>>;
