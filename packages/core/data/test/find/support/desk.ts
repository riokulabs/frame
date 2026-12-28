// A helpdesk whose tickets have a field of each kind, with the roles of a test and a short way to save and to ask.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type Asker, makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRole, type FoundRecord, type Ref } from "@unpublished/contracts";
import { type Asking, makeFinder } from "@unpublished/data";
import { type Database, type Session, stored } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { databaseFor } from "../../support/database.ts";
import { preparedBy } from "../../support/prepared-by.ts";

export const app = (id: string) => ({ owner: "app", id });
export const free = { required: false, unique: false } as const;
export const collection = (name: string, fields: Field[], indexes: Collection["indexes"] = []): Collection => ({
  ...{ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes, pointedAtBy: [] },
});
const text = (name: string): Field => ({ ...app(`fld_${name}`), name, type: "string", max: 200, ...free });
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [{ id: "st_open", name: "opened", category: "active", effects: [] }],
};
const relation = (name: string, target: Ref = app("col_customer")): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "relation", ...free },
  ...{ target, global: false, onDelete: "restrict" },
});
const memberRef = { owner: "core", id: "col_member" } as const;
export const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}` },
  collections: [
    collection("ticket", [
      ...[text("title"), text("team"), text("secret")],
      { ...app("fld_urgent"), name: "urgent", type: "boolean", required: false },
      { ...app("fld_fee"), name: "fee", type: "money", required: false },
      { ...app("fld_shift"), name: "shift", type: "period", required: false },
      { ...app("fld_visit"), name: "visit", type: "zonedDatetime", required: false },
      ...[status, relation("customer")],
    ]),
    {
      ...collection("customer", [text("name"), text("note"), relation("parent"), relation("keeper", memberRef)]),
      pointedAtBy: [{ collection: app("col_ticket"), field: app("fld_customer") }],
    },
  ],
  core: [coreMember],
};

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
export const [acme, birch, ana] = [uuid("aa"), uuid("bb"), uuid("cc")];
/** The larger the number, the later it was made. */
export const idOf = (number: number) => uuid(String(number));
export const member = (...roles: string[]): Principal => ({ kind: "member", member: ana, roles });
export const agent = (roles: string[], ofAna: string[]): Principal => ({
  ...{ kind: "agent", chain: [{ roles }], actsFor: { member: ana, roles: ofAna } },
});

/** Reading these fields of a collection, on all records or on those that fit. */
export const readsOf = (name: string, fields: readonly string[], where?: (record: Fields, member: never) => unknown) =>
  allow(`${name}.read`, {
    fields,
    ...(where === undefined ? {} : { where: ({ record, principal }: Rule) => where(record, principal.member) }),
  } as never);
interface Rule {
  readonly record: Fields;
  readonly principal: { readonly member: never };
}
type Fields = Readonly<Record<string, { eq(value: string): unknown; in(values: readonly string[]): unknown }>>;
/** Reading tickets, all of them or those of one team, with these fields. */
export const reads = (fields: readonly string[], team?: string) =>
  readsOf("ticket", fields, team === undefined ? undefined : (record) => record.team?.eq(team));

type Grants = Readonly<Record<string, readonly ReturnType<typeof reads>[]>>;
type Rows = readonly (readonly [number: number, columns: Saved])[];
type Saved = Readonly<Record<string, unknown>>;
const moment = stored("datetime", "2026-12-23T10:00:00Z");

export function accessFor(roles: Grants, of: Model = model) {
  const outcome = makeAccess({
    ...{ model: of, catalog: [], plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: Object.entries(roles).map(([name, grants]) => ({
      ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
    })),
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}

type MarkKeys = NonNullable<Parameters<typeof makeFinder>[0]["markKeys"]>;
interface Given {
  readonly foreignKeys?: boolean;
  readonly model?: Model;
  readonly markKeys?: MarkKeys;
}
/** Who asks, and where. With another model or other keys, it is another release of the app. */
interface From extends Omit<Given, "foreignKeys"> {
  readonly at?: Database | Session;
  readonly workspace?: string;
  readonly asker?: Asker;
}

export async function desk(t: TestContext, roles: Grants, given: Given = {}) {
  const { model: own = model, foreignKeys = true } = given;
  const { database, tables, options, renewStatistics, planOf } = await databaseFor(t, own, { foreignKeys });
  const finderFor = (of: Model, markKeys: Given["markKeys"] = []) =>
    makeFinder({ model: of, tables, access: accessFor(roles, of), markKeys });
  const usual = finderFor(own, given.markKeys);
  const asking = (bearers: readonly Principal[], asker: Asker = { kind: "member", member: ana }): Asking => ({
    ...{ asker, bearers, now: "2026-12-23T10:00:00.000Z", zone: "UTC" },
  });
  /** By their numbers, in the order in which they stand. The columns are those of the table. */
  const save = async (session: Session, rows: Rows, table = "ticket") => {
    const always = { version: 1, edit_version: 1, created_at: moment, updated_at: moment };
    const state = table === "ticket" ? { status: "st_open" } : {};
    for (const [number, columns] of rows) {
      const record = { workspace_id: session.workspaceId, id: idOf(number), ...always, ...state, ...columns };
      await session.run(session.build.insertInto(table).values(record));
    }
  };
  return {
    ...{ database, tables, save, options, renewStatistics, planOf },
    saveIn: (workspace: string, rows: Rows, table?: string) =>
      database.transaction(workspace, (session) => save(session, rows, table)),
    find: (
      bearers: readonly Principal[],
      question: object = {},
      { at = database, workspace = acme, asker, ...other }: From = {},
    ) => {
      const isUsual = other.model === undefined && other.markKeys === undefined;
      const finder = isUsual ? usual : finderFor(other.model ?? own, other.markKeys ?? given.markKeys);
      return finder.find(at, workspace, { from: "ticket", ...question }, asking(bearers, asker));
    },
  };
}
/** What a question sends goes through `rows`, also from the session with a time of its own (RFC 27 rule 42). */
export const sendingBy = (session: Session, rows: Session["rows"]): Session => ({
  ...session,
  rows,
  prepared: preparedBy(rows),
  within: () => sendingBy(session, rows),
});
export const numbersOf = (records: readonly FoundRecord[]) => records.map(({ id }) => Number(id.slice(-12)));
