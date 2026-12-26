// A helpdesk whose tickets are assigned to members, with those members and a short way to save, to look and to ask.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import {
  allow,
  type CatalogAction,
  defineRole,
  type Collection as Records,
  type RuleFunction,
  related,
} from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { makeFinder } from "../../../src/find/find.ts";
import { giveOut } from "../../../src/give-out/give-out.ts";
import { restore } from "../../../src/restore/restore.ts";
import { historyOf } from "../../../src/run/history-of.ts";
import { makeRecordStore } from "../../../src/run/run.ts";
import { type NamedRecord, savesOf } from "../../../src/save/save.ts";
import { databaseFor } from "../../support/database.ts";
import { acme, anaId, birch, idOf, now } from "./desk.ts";
import { everythingIn } from "./everything.ts";

const app = (id: string) => ({ owner: "app", id });
const memberRef = { owner: "core", id: "col_member" } as const;
const free = { required: false, unique: false } as const;
const fields: Field[] = [
  { ...app("fld_title"), name: "title", type: "string", max: 20, ...free },
  {
    ...{ ...app("fld_assignee"), name: "assignee", type: "relation", ...free },
    ...{ target: memberRef, global: false, onDelete: "restrict" },
  },
];
const ticket: Collection = {
  ...{ ...app("col_ticket"), name: "ticket", plural: "tickets", scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [] },
};
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, collections: [ticket] },
  core: [{ ...coreMember, pointedAtBy: [{ collection: app("col_ticket"), field: app("fld_assignee") }] }],
};

export const [tom, ben, theirs, nobody] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
/** Ben has none. */
export const nameOf: Readonly<Record<string, string>> = { [anaId]: "Ana", [tom]: "Tom", [theirs]: "Zoe" };
/** What the table of the members has besides, and nobody may see. */
export const userOf = { [anaId]: idOf(71), [tom]: idOf(72), [ben]: idOf(73), [theirs]: idOf(74) };

const all = ["title", "assignee"];
const isMine: RuleFunction = ({ record, principal }) => record.assignee.eq(principal.member);
const isMe: RuleFunction = ({ record, principal }) => record.id.eq(principal.member);
const reads = allow("ticket.read", { fields: all });
const creates = allow("ticket.create", { fields: all });
const members = allow("core.member.read");
const roles = {
  agent: [creates, reads, members],
  "without-members": [creates, reads],
  "only-self": [creates, reads, allow("core.member.read", { where: isMe })],
  "without-names": [creates, reads, allow("core.member.read", { fields: [] })],
  "own-tickets": [allow("ticket.read", { fields: all, where: isMine }), members],
  "creates-own": [allow("ticket.create", { fields: all, where: isMine }), reads, members],
  // Whoever has a ticket already gets no other one.
  "to-the-idle": [
    ...[reads, members],
    allow("ticket.create", {
      fields: all,
      where: ({ record }) => related(record.assignee, "ticket.assignee").none((one) => one.title.isSet()),
    }),
  ],
};
export const by = (...names: (keyof typeof roles)[]): Principal[] =>
  names.map((name) => ({ kind: "member", member: anaId, roles: [name] }));

const action = (name: string, changes: string[]): CatalogAction => ({
  ...{ name, owner: "app", source: "code", version: 1, summary: "One", input: {}, output: {}, takesVersion: false },
  ...{
    systemWorkspaceOnly: false,
    writes: [],
    creates: [],
    changes,
    deletes: [],
    restores: [],
    rounds: {},
    calls: [],
    emits: [],
  },
  ...{ permissions: [name], risk: "low" },
});
const catalog: CatalogAction[] = [
  { ...action("ticket.create", []), source: "collection" },
  action("ticket.greet", []),
  action("ticket.promote", ["core.member"]),
];

function accessOf() {
  const outcome = makeAccess({
    ...{ model, catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}

async function addMember({ build, run, workspaceId }: Session, id: string, state: string) {
  const at = stored("datetime", now);
  await run(
    build.insertInto("sys_member").values({
      ...{ workspace_id: workspaceId, id, version: 1, edit_version: 1, created_at: at, updated_at: at },
      ...{ user_id: userOf[id] ?? null, kind: "person", state, name: nameOf[id] ?? null },
    }),
  );
}

/** Ana, Tom and Ben, who is not active any more, and somebody in another workspace. */
export async function memberDesk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const access = accessOf();
  await database.transaction(acme, async (session) => {
    await addMember(session, anaId, "active");
    await addMember(session, tom, "active");
    await addMember(session, ben, "suspended");
  });
  await database.transaction(birch, (session) => addMember(session, theirs, "active"));
  const options = { model, tables, access, catalog };
  const finder = makeFinder({ model, tables, access });
  let next = 100;
  const inAction = <T>(name: string, run: (save: ReturnType<ReturnType<typeof savesOf>>) => Promise<T>) =>
    database.transaction(acme, (session) => {
      const head = { id: idOf(next++), now, newId: () => idOf(next++), action: name, member: anaId };
      return run(
        savesOf(options, { remove, restore, giveOut, historyOf })(session, {
          ...head,
          cause: "request",
          caller: "member:1",
        }),
      );
    });
  const partOf = (save: ReturnType<ReturnType<typeof savesOf>>, bearers: readonly Principal[], name: string) =>
    save.part({ name, by: { kind: "member", member: anaId } }, bearers).data;
  return {
    make: (values: object, bearers = by("agent"), name = "ticket.create") =>
      inAction("ticket.create", async (save) => {
        const { id } = await partOf(save, bearers, name)("ticket").create({ ...values });
        await save.end([]);
        return id;
      }),
    get: (id: string, bearers = by("agent"), options: Parameters<Records["get"]>[1] = {}) =>
      inAction("ticket.greet", (save) => partOf(save, bearers, "ticket.greet")("ticket").get(id, options)),
    /** What code does with the members themselves. */
    withMembers: (work: (members: Records) => Promise<void>) =>
      inAction("ticket.greet", (save) => work(partOf(save, by("agent"), "ticket.greet")("core.member"))),
    load: (named: readonly NamedRecord[], name = "ticket.greet") => inAction(name, (save) => save.load(named)),
    missing: (named: readonly NamedRecord[]) => makeRecordStore(database, options).missing(acme, named),
    find: async (question: object, bearers = by("agent")) => {
      const asking = { asker: { kind: "member", member: anaId } as const, bearers, now, zone: "UTC" };
      return (await finder.find(database, acme, { from: "ticket", ...question }, asking)).records;
    },
    everything: () => everythingIn(database, tables),
  };
}
