// A helpdesk in which records are made: its model, the roles of a test, and a way to begin an action.
import assert from "node:assert/strict";
import { type Access, makeAccess, type Principal } from "@unpublished/access";
import {
  allow,
  type CatalogAction,
  defineRestriction,
  defineRole,
  type RuleFunction,
  related,
} from "@unpublished/contracts";
import { type Session, type Table, tablesOf } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { remove } from "../../../src/delete/delete.ts";
import { giveOut } from "../../../src/give-out/give-out.ts";
import { restore } from "../../../src/restore/restore.ts";
import { historyOf } from "../../../src/run/history-of.ts";
import { type ChangePart, type CommitHead, savesOf } from "../../../src/save/save.ts";
import { claim, claimActions, claimRoles, claimsStay } from "./claims.ts";
import { deletingActions, deletingRoles, keptStays } from "./deleting.ts";

const app = (id: string) => ({ owner: "app", id });
const free = { required: false, unique: false } as const;
const collection = (name: string, fields: Field[], more: Partial<Collection> = {}): Collection => ({
  ...{ ...app(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [], ...more },
});
const base = (name: string) => ({ ...app(`fld_${name}`), name });
const text = (name: string): Field => ({ ...base(name), type: "string", max: 20, ...free });
const link = (name: string, target: string, required = false): Field => ({
  ...{ ...base(name), type: "relation", required, unique: false, target: app(target) },
  ...{ global: false, onDelete: "restrict" },
});
const fromTask = (field: string) => ({ collection: app("col_task"), field: app(`fld_${field}`) });
const state = (name: string): Field => ({
  ...{ ...base(name), type: "state", initial: app("st_new"), transitions: [] },
  states: [
    { id: "st_new", name: "fresh", category: "new", effects: [] },
    { id: "st_ok", name: "approved", category: "done", effects: [] },
    { id: "st_shut", name: "shut", category: "done", effects: ["locked"] },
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
      link("customer", "col_customer"),
    ]),
    collection("customer", [text("name"), text("region")], {
      pointedAtBy: [fromTask("customer"), fromTask("helper")],
    }),
    collection(
      "task",
      [
        text("title"),
        link("customer", "col_customer", true),
        link("helper", "col_customer"),
        link("parent", "col_task"),
      ],
      { pointedAtBy: [fromTask("parent")] },
    ),
    collection("note", [{ ...base("label"), type: "string", max: 20, default: "new", ...free }]),
    collection("event", [text("label"), { ...base("count"), type: "integer", ...free }], { mode: "append-only" }),
    claim,
    ...["invoice", "receipt"].map((name) => collection(name, [{ ...base("number"), type: "number", unique: true }])),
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
  core: [coreMember],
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
const given = every.filter((name) => name !== "status");
const kinds = ["body", "count", "large", "rate", "share", "urgent", "day", "clock", "due", "fee", "shift", "visit"];
const ofSupport: RuleFunction = ({ record }) => record.team.eq("support");
const ofSales: RuleFunction = ({ record }) => record.team.eq("sales");
const notClosed: RuleFunction = ({ record }) => record.title.ne("closed");
const forKim: RuleFunction = ({ record }) => record.customer.name.eq("Kim");
const ofTask = ["title", "customer", "helper", "parent"];
const task = (where?: RuleFunction, fields = ofTask) =>
  allow("task.create", { fields, ...(where === undefined ? {} : { where }) });
const customers = allow("customer.read", { fields: ["name", "region"] });
const north: RuleFunction = ({ record }) => record.region.eq("north");
const readsAll = allow("ticket.read", { fields: every });
const reads = [readsAll, allow("customer.read", { fields: ["name"] })];
const roles = {
  writer: [
    ...[allow("ticket.create", { fields: every }), allow("ticket.read", { fields: every })],
    ...[allow("customer.create", { fields: ["name"] }), allow("sample.create", { fields: kinds })],
    ...[allow("note.create", { fields: ["label"] }), allow("event.create", { fields: ["label", "count"] })],
    ...[allow("invoice.create"), allow("receipt.create"), allow("invoice.read", { fields: ["number"] })],
  ],
  "without-secret": [
    allow("ticket.create", { fields: ["title", "reference", "team"] }),
    allow("ticket.read", { fields: ["title"] }),
  ],
  "of-support": [allow("ticket.create", { fields: every, where: ofSupport })],
  tasker: [task(), allow("task.read", { fields: ofTask }), customers],
  "tasker-in-north": [task(), allow("customer.read", { fields: ["name"], where: north })],
  "tasker-for-north": [task(({ record }) => record.customer.region.eq("north")), customers],
  "tasker-without-helper": [task(undefined, ["title", "customer"]), customers],
  "tasker-of-parents": [
    task(({ record }) => related(record, "task.parent").some((one) => one.title.isSet())),
    ...[customers, allow("task.read", { fields: ofTask })],
  ],
  "tasker-below-top": [
    task(({ record }) => record.parent.title.eq("top")),
    ...[customers, allow("task.read", { fields: ofTask })],
  ],
  // The customer has no urgent task when this one is there.
  "tasker-of-calm": [
    task(({ record }) => related(record.customer, "task.customer").none((one) => one.title.eq("urgent"))),
    customers,
  ],
  "reader-in-north": [
    allow("task.read", { fields: ofTask, where: ({ record }) => record.customer.region.eq("north") }),
    customers,
  ],
  editor: [
    ...[allow("ticket.update", { fields: given }), allow("ticket.read", { fields: every }), allow("ticket.raise")],
    ...[allow("sample.update", { fields: kinds }), allow("sample.read", { fields: kinds })],
    allow("event.read", { fields: ["label", "count"] }),
  ],
  "editor-without-secret": [
    allow("ticket.update", { fields: ["title", "secret"] }),
    allow("ticket.read", { fields: ["title"] }),
  ],
  // The secret can be read only while the ticket is one of support.
  "editor-near-support": [
    allow("ticket.update", { fields: ["secret", "team"] }),
    allow("ticket.read", { fields: ["title", "team"] }),
    allow("ticket.read", { fields: ["secret"], where: ofSupport }),
  ],
  "editor-of-support": [
    allow("ticket.update", { fields: given, where: ofSupport }),
    ...[allow("ticket.read", { fields: every }), allow("ticket.raise", { where: ofSupport })],
  ],
  // Each covers one field of the same tickets.
  "title-of-support": [allow("ticket.update", { fields: ["title"], where: ofSupport }), readsAll],
  "secret-of-support": [allow("ticket.update", { fields: ["secret"], where: ofSupport })],
  // From sales to anywhere: it says nothing about a ticket of support.
  "mover-of-sales": [
    allow("ticket.update", { fields: given, where: ofSales, check: ({ record }) => record.title.isSet() }),
    allow("ticket.raise", { where: ofSales, check: ({ record }) => record.title.isSet() }),
  ],
  // The ticket has to be one of sales afterwards.
  "giver-to-sales": [
    allow("ticket.raise", { where: ofSupport, check: ofSales }),
    allow("ticket.read", { fields: every, where: ofSupport }),
  ],
  "task-editor": [
    ...[allow("task.update", { fields: ofTask }), allow("task.read", { fields: ofTask }), allow("ticket.raise")],
    ...[customers, allow("customer.update", { fields: ["name", "region"] })],
  ],
  "task-editor-in-north": [
    ...[allow("task.update", { fields: ofTask }), allow("task.read", { fields: ofTask }), allow("ticket.raise")],
    allow("customer.read", { fields: ["name"], where: north }),
  ],
  "task-editor-below-top": [
    allow("task.update", { fields: ofTask, where: ({ record }) => record.parent.title.eq("top") }),
    ...[allow("task.read", { fields: ofTask }), customers],
  ],
  "task-editor-for-north": [
    allow("task.update", { fields: ofTask, where: ({ record }) => record.customer.region.eq("north") }),
    ...[allow("task.read", { fields: ofTask }), customers],
  ],
  ...claimRoles,
  ...deletingRoles,
  reader: [allow("ticket.read", { fields: every })],
  "note-reader": [allow("note.read", { fields: ["label"] })],
  "reader-of-support": [allow("ticket.read", { fields: ["title", "team"], where: ofSupport })],
  worker: [...["ticket.close", "ticket.watch", "ticket.escalate", "ticket.pass"].map((name) => allow(name)), ...reads],
  "closer-of-support": [allow("ticket.close", { where: ofSupport }), ...reads],
  "closer-for-kim": [allow("ticket.close", { where: forKim }), ...reads],
};
const restriction = defineRestriction("ticket.create", {
  ...{ must: notClosed, message: "No ticket is called closed." },
});
const onlyOpen = defineRestriction("ticket.close", {
  ...{ must: ({ record }) => record.title.ne("locked"), message: "A ticket that is called locked stays open." },
});
const notBlocked = defineRestriction("task.create", {
  ...{ must: ({ record }) => record.customer.name.ne("blocked"), message: "This customer gets no new tasks." },
});
const staysOpen = defineRestriction("task.update", {
  ...{ must: ({ record }) => record.customer.name.ne("blocked"), message: "The tasks of this customer stay." },
});
/** Every note that a test makes fits it. */
const notGone = defineRestriction("note.read", {
  ...{ must: ({ record }) => record.label.ne("gone"), message: "Nobody reads a note that is called gone." },
});
const restrictions = {
  ...{ closed: restriction, open: onlyOpen, blocked: notBlocked, claims: claimsStay, gone: notGone },
  ...{ kept: keptStays, stays: staysOpen },
};
const creates = (collection: string): CatalogAction => ({
  ...{ name: `${collection}.create`, owner: "app", source: "collection", version: 1, summary: "Makes one", input: {} },
  ...{ output: {}, takesVersion: false, systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [] },
  ...{ restores: [], rounds: {}, calls: [], emits: [], permissions: [`${collection}.create`], risk: "low" },
});

const onOne = (collection: string, name: string, more: Partial<CatalogAction>): CatalogAction => ({
  ...{ ...creates(collection), name, source: "code", target: "id", permissions: [name] },
  input: { id: { type: "id", settings: { collection }, required: true, nullable: false, notEmpty: false } },
  ...more,
});
const onTicket = (name: string, more: Partial<CatalogAction>) => onOne("ticket", name, more);
/** `ticket.watch` changes nothing. `ticket.escalate` changes tickets only through the action that it calls. */
export const catalog: readonly CatalogAction[] = [
  ...model.collections.map(({ name }) => creates(name)),
  onTicket("ticket.update", { source: "collection", takesVersion: true, changes: ["ticket"] }),
  onTicket("ticket.raise", { changes: ["ticket", "sample", "event", "task", "customer", "claim"] }),
  ...["sample", "task", "customer"].map((name) =>
    onOne(name, `${name}.update`, { source: "collection", takesVersion: true, changes: [name] }),
  ),
  ...claimActions(onOne),
  ...deletingActions(onOne),
  onTicket("ticket.close", { changes: ["ticket.title"] }),
  onTicket("ticket.watch", {}),
  onTicket("ticket.escalate", { calls: ["ticket.close"] }),
  onTicket("ticket.pass", { changes: ["ticket"], deletes: ["customer"] }),
];

function accessOf(): Access {
  const outcome = makeAccess({
    ...{
      model,
      catalog,
      plugins: [],
      shown: () => ({ and: [] }),
      holdsSecret: () => false,
    },
    own: [
      ...Object.entries(roles).map(([name, grants]) => ({
        ...{ file: `access/${name}.ts`, name, value: defineRole(name, { grants }) },
      })),
      ...Object.entries(restrictions).map(([name, value]) => ({ file: `access/${name}.ts`, name, value })),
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
  const save = savesOf({ model, tables, access, catalog }, { remove, restore, giveOut, historyOf })(session, {
    ...{ id: commitId, now, newId: () => idOf(next++), action: "ticket.create", cause: "request", caller: "member:1" },
    ...{ member: anaId, ...head },
  });
  const { data, move } = save.part({ name: "ticket.create", by: ana, ...part }, bearers ?? [member("writer")]);
  return { save, data, move, create: (values: object, name = "ticket") => data(name).create({ ...values }) };
}

/** For what has to be refused before anything reaches a server. */
export function withoutServer(acting?: Acting) {
  const built = tablesOf("postgres", model);
  assert.ok(built.ok, JSON.stringify(built));
  const reached = () => assert.fail("A statement was sent.");
  const session = { workspaceId: acme, build: undefined, rows: reached, run: reached } as unknown as Session;
  return begun(session, built.tables, acting);
}
