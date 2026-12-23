// A helpdesk whose tickets have a field of each kind, with the roles of a test and a short way to save and to ask.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRole, type FoundRecord } from "@unpublished/contracts";
import { type Asking, makeFinder } from "@unpublished/data";
import { type Database, type Session, stored } from "@unpublished/database";
import type { Collection, Field, Model } from "@unpublished/schema";
import { databaseFor } from "../../support/database.ts";

const app = (id: string) => ({ owner: "app", id });
const free = { required: false, unique: false } as const;
const collection = (name: string, fields: Field[]): Collection => ({
  ...{ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [] },
});
const text = (name: string): Field => ({ ...app(`fld_${name}`), name, type: "string", max: 200, ...free });
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [{ id: "st_open", name: "opened", category: "active", effects: [] }],
};
const customer: Field = {
  ...{ ...app("fld_customer"), name: "customer", type: "relation", ...free },
  ...{ target: app("col_customer"), global: false, onDelete: "restrict" },
};
export const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}` },
  collections: [
    collection("ticket", [
      ...[text("title"), text("team"), text("secret")],
      { ...app("fld_urgent"), name: "urgent", type: "boolean", required: false },
      { ...app("fld_fee"), name: "fee", type: "money", required: false },
      { ...app("fld_shift"), name: "shift", type: "period", required: false },
      { ...app("fld_visit"), name: "visit", type: "zonedDatetime", required: false },
      ...[status, customer],
    ]),
    collection("customer", [text("name")]),
  ],
  core: [{ ...{ owner: "core", id: "col_member" }, name: "core.member", scope: "workspace", pointedAtBy: [] }],
};

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
export const [acme, birch, ana] = [uuid("aa"), uuid("bb"), uuid("cc")];
/** The larger the number, the later it was made. */
export const idOf = (number: number) => uuid(String(number));
export const member = (...roles: string[]): Principal => ({ kind: "member", member: ana, roles });
export const agent = (roles: string[], ofAna: string[]): Principal => ({
  ...{ kind: "agent", chain: [{ roles }], actsFor: { member: ana, roles: ofAna } },
});

/** Reading tickets, all of them or those of one team, with these fields. */
export const reads = (fields: readonly string[], team?: string) =>
  allow("ticket.read", {
    fields,
    ...(team === undefined ? {} : { where: ({ record }: { record: Record<string, never> }) => teamIs(record, team) }),
  } as never);
const teamIs = (record: Record<string, never>, team: string) =>
  (record.team as unknown as { eq(value: string): unknown }).eq(team);

export type Grants = Readonly<Record<string, readonly ReturnType<typeof reads>[]>>;
export type Saved = Readonly<Record<string, unknown>>;
const moment = stored("datetime", "2026-12-23T10:00:00Z");

export function accessFor(roles: Grants) {
  const outcome = makeAccess({
    ...{ model, catalog: [], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}

export async function desk(t: TestContext, roles: Grants) {
  const { database, tables } = await databaseFor(t, model);
  const finder = makeFinder({ model, tables, access: accessFor(roles) });
  const asking = (bearers: readonly Principal[]): Asking => ({
    ...{ asker: { kind: "member", member: ana }, bearers, now: "2026-12-23T10:00:00.000Z", zone: "UTC" },
  });
  const now = (session: Session) => ({
    workspace_id: session.workspaceId,
    version: 1,
    edit_version: 1,
    status: "st_open",
  });
  /** By their numbers, in the order in which they stand. The columns are those of the table. */
  const save = async (session: Session, rows: readonly (readonly [number: number, columns: Saved])[]) => {
    for (const [number, columns] of rows) {
      const times = { created_at: moment, updated_at: moment };
      await session.run(
        session.build.insertInto("ticket").values({ ...now(session), ...times, id: idOf(number), ...columns }),
      );
    }
  };
  return {
    ...{ database, save },
    saveIn: (workspace: string, rows: Parameters<typeof save>[1]) =>
      database.transaction(workspace, (session) => save(session, rows)),
    find: (
      bearers: readonly Principal[],
      question: object = {},
      { at = database, workspace = acme }: { at?: Database | Session; workspace?: string } = {},
    ) => finder.find(at, workspace, { from: "ticket", ...question }, asking(bearers)),
  };
}
export const numbersOf = (records: readonly FoundRecord[]) => records.map(({ id }) => Number(id.slice(-12)));
