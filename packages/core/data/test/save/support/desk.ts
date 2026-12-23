// A helpdesk in which records are made: its model, the roles of a test, and a way to begin an action.
import assert from "node:assert/strict";
import { type Access, makeAccess, type Principal } from "@unpublished/access";
import { allow, type CatalogAction, defineRestriction, defineRole, type RuleFunction } from "@unpublished/contracts";
import { type Session, type Table, tablesOf } from "@unpublished/database";
import type { Collection, Field, Model } from "@unpublished/schema";
import { type ChangePart, type CommitHead, savesOf } from "../../../src/save/save.ts";

const app = (id: string) => ({ owner: "app", id });
const free = { required: false, unique: false } as const;
const collection = (name: string, fields: Field[], more: Partial<Collection> = {}): Collection => ({
  ...{ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [], ...more },
});
const base = (name: string) => ({ ...app(`fld_${name}`), name });
const text = (name: string): Field => ({ ...base(name), type: "string", max: 20, ...free });
const state = (name: string): Field => ({
  ...{ ...base(name), type: "state", initial: app("st_new"), transitions: [] },
  states: [
    { id: "st_new", name: "fresh", category: "new", effects: [] },
    { id: "st_ok", name: "approved", category: "done", effects: [] },
  ],
});
export const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}` },
  collections: [
    collection("ticket", [
      { ...base("title"), type: "string", max: 20, required: true, unique: false },
      {
        ...base("priority"),
        type: "enum",
        options: ["low", "normal"],
        default: "normal",
        required: true,
        unique: false,
      },
      { ...base("reference"), type: "string", max: 20, required: false, unique: true },
      ...[text("team"), text("secret"), state("status")],
      {
        ...base("customer"),
        type: "relation",
        ...free,
        target: app("col_customer"),
        global: false,
        onDelete: "restrict",
      },
    ]),
    collection("customer", [text("name")]),
    collection("invoice", [{ ...base("number"), type: "number", unique: true }]),
    collection("sample", [
      { ...base("body"), type: "text", required: false },
      { ...base("count"), type: "integer", ...free },
      { ...base("large"), type: "bigint", ...free },
      { ...base("rate"), type: "decimal", precision: 6, scale: 2, ...free },
      { ...base("share"), type: "float", required: false },
      { ...base("urgent"), type: "boolean", required: false },
      { ...base("day"), type: "date", ...free },
      { ...base("clock"), type: "time", ...free },
      { ...base("due"), type: "datetime", ...free },
      { ...base("fee"), type: "money", required: false },
      { ...base("shift"), type: "period", required: false },
      { ...base("visit"), type: "zonedDatetime", required: false },
    ]),
  ],
  core: [{ ...{ owner: "core", id: "col_member" }, name: "core.member", scope: "workspace", pointedAtBy: [] }],
};

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
export const [acme, birch, anaId] = [uuid("aa"), uuid("bb"), uuid("cc")];
export const idOf = (number: number) => uuid(String(number));
export const commitId = uuid("c0");
export const now = "2026-12-23T10:00:00.123Z";

export const member = (...roles: string[]): Principal => ({ kind: "member", member: anaId, roles });
export const system = (...roles: string[]): Principal => ({ kind: "system", roles });
export const ana = { kind: "member", member: anaId } as const;

const every = ["title", "priority", "reference", "team", "secret", "status", "customer"];
const kinds = ["body", "count", "large", "rate", "share", "urgent", "day", "clock", "due", "fee", "shift", "visit"];
const ofSupport: RuleFunction = ({ record }) => record.team.eq("support");
const notClosed: RuleFunction = ({ record }) => record.title.ne("closed");
const roles = {
  writer: [
    ...[allow("ticket.create", { fields: every }), allow("ticket.read", { fields: every })],
    ...[allow("customer.create", { fields: ["name"] }), allow("sample.create", { fields: kinds })],
    ...[allow("invoice.create")],
  ],
  "without-secret": [
    allow("ticket.create", { fields: ["title", "reference", "team"] }),
    allow("ticket.read", { fields: ["title"] }),
  ],
  "of-support": [allow("ticket.create", { fields: every, where: ofSupport })],
  reader: [allow("ticket.read", { fields: every })],
};
const restriction = defineRestriction("ticket.create", {
  ...{ must: notClosed, message: "No ticket is called closed." },
});
const creates = (collection: string): CatalogAction => ({
  ...{ name: `${collection}.create`, owner: "app", source: "collection", version: 1, summary: "Makes one", input: {} },
  ...{ output: {}, takesVersion: false, systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [] },
  ...{ restores: [], calls: [], emits: [], permissions: [`${collection}.create`], risk: "low" },
});

function accessOf(): Access {
  const outcome = makeAccess({
    ...{
      model,
      catalog: model.collections.map(({ name }) => creates(name)),
      plugins: [],
      shown: () => ({ and: [] }),
      holdsSecret: () => false,
    },
    own: [
      ...Object.entries(roles).map(([name, grants]) => ({
        ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
      })),
      { file: "access/closed.ts", name: "closed", value: restriction },
    ],
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}
export const access = accessOf();

export interface Acting {
  readonly bearers?: readonly Principal[];
  readonly head?: Partial<CommitHead>;
  readonly part?: Partial<ChangePart>;
  /** The number of the first new ID. */
  readonly from?: number;
}

/** Begins the action `ticket.create`, asked by Ana with the role `writer`, unless something else is said. */
export function begun(session: Session, tables: readonly Table[], { bearers, head, part, from = 100 }: Acting = {}) {
  let next = from;
  const save = savesOf({ model, tables, access })(session, {
    ...{ id: commitId, now, newId: () => idOf(next++), action: "ticket.create", cause: "request", caller: "member:1" },
    ...{ member: anaId, ...head },
  });
  const { data } = save.part({ name: "ticket.create", by: ana, ...part }, bearers ?? [member("writer")]);
  return { save, data, create: (values: object, name = "ticket") => data(name).create({ ...values }) };
}

/** For what has to be refused before anything reaches a server. */
export function withoutServer(acting?: Acting) {
  const built = tablesOf("postgres", model);
  assert.ok(built.ok, JSON.stringify(built));
  const reached = () => assert.fail("A statement was sent.");
  const session = { workspaceId: acme, build: undefined, rows: reached, run: reached } as unknown as Session;
  return begun(session, built.tables, acting);
}
