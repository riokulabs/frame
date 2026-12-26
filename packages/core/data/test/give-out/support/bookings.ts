// Tents that are booked, repaired and given back, and pools of chairs and tables that are lent, by somebody who may do everything.
import type { TestContext } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import type { Database, Table } from "@unpublished/database";
import type { Collection, Field, Model, Take } from "@unpublished/schema";
import { TakenError } from "../../../src/give-out/give-out.ts";
import type { PartAccess } from "../../../src/save/save.ts";
import { releaseOn } from "../../delete/support/acting.ts";
import { deletingFor } from "../../delete/support/deleting.ts";
import { link, modelOf, text } from "../../delete/support/models.ts";
import { acme, idOf, member } from "../../save/support/desk.ts";

const app = (id: string) => ({ owner: "app", id });
const period = { ...text("period"), type: "period" } as unknown as Field;
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open") },
  states: [
    { id: "st_open", name: "open", category: "active", effects: [] },
    { id: "st_off", name: "off", category: "canceled", effects: [] },
  ],
  transitions: [
    { action: "cancel", from: [app("st_open")], to: app("st_off"), require: [] },
    { action: "reopen", from: [app("st_off")], to: app("st_open"), require: [] },
  ],
};
const take = (more: Partial<Take> = {}): Take => ({
  ...{ id: "tak_tent", thing: app("fld_tent"), during: app("fld_period") },
  ...more,
});
const count = (name: string) => ({ ...text(name), type: "integer", required: true, max: 1_000 }) as unknown as Field;
const seat = { ...text("seat"), max: 512 } as Field;
const plain = modelOf({
  customer: [text("name")],
  tent: [text("name")],
  booking: [link("customer", "customer", "cascade"), link("tent", "tent", "unlink"), period, text("note"), status],
  repair: [link("tent", "tent", "unlink"), period],
  pool: [count("size"), count("tables")],
  loan: [link("pool", "pool", "unlink"), period, count("chairs"), text("note")],
  visit: [link("pool", "pool", "unlink"), period],
  dinner: [link("pool", "pool", "unlink"), period, count("covers")],
  closing: [link("pool", "pool", "unlink"), period],
  party: [link("pool", "pool", "unlink"), period, count("chairs"), count("covers")],
  event: [text("name")],
  place: [link("event", "event", "unlink"), seat, text("note")],
  meal: [link("event", "event", "unlink"), seat],
  desk: [link("event", "event", "unlink"), seat, period],
  box: [
    link("event", "event", "unlink"),
    { ...text("side"), type: "enum", options: ["left", "right"] } as unknown as Field,
  ],
  gala: [link("event", "event", "unlink")],
});
const ofEvent = { thing: app("fld_event") };
const ofPool = { id: "tak_pool", thing: app("fld_pool") };
/**
 * A booked tent is cleaned for an hour afterwards. A tent in repair is not. A visit takes one chair, a dinner tables, and a closing
 * the whole pool. A place and a meal are given out by the seat, a desk by its seat for some hours, a box by its side, and a gala is the whole event.
 */
const takes: Readonly<Record<string, readonly Take[]>> = {
  booking: [take({ after: 60 })],
  repair: [take()],
  loan: [take({ ...ofPool, of: app("fld_size"), amount: app("fld_chairs") })],
  visit: [take({ ...ofPool, of: app("fld_size") })],
  dinner: [take({ ...ofPool, of: app("fld_tables"), amount: app("fld_covers") })],
  closing: [take(ofPool)],
  party: [
    take({ ...ofPool, id: "tak_chairs", of: app("fld_size"), amount: app("fld_chairs") }),
    take({ ...ofPool, id: "tak_tables", of: app("fld_tables"), amount: app("fld_covers") }),
  ],
  place: [{ id: "tak_place", ...ofEvent, value: app("fld_seat") }],
  meal: [{ id: "tak_meal", ...ofEvent, value: app("fld_seat") }],
  desk: [take({ id: "tak_desk", ...ofEvent, value: app("fld_seat"), after: 60 })],
  box: [{ id: "tak_box", ...ofEvent, value: app("fld_side") }],
  gala: [{ id: "tak_gala", ...ofEvent }],
};
export const model: Model = {
  ...plain,
  collections: plain.collections.map((one): Collection => {
    const own = takes[one.name];
    return own === undefined ? one : { ...one, takes: own };
  }),
};
/** The same without anything that is taken. */
export const withoutTakes = plain;

const all = [member("all")];
const verbs = ["create", "read", "update", "delete", "restore"];
const own = {
  all: defineRole("all", {
    grants: [
      ...model.collections.flatMap(({ name }) => verbs.map((verb) => allow(`${name}.${verb}`))),
      ...["booking.cancel", "booking.reopen", "desk.sort"].map((name) => allow(name)),
    ],
  }),
};
const names = model.collections.map(({ name }) => name);

interface Desk {
  readonly database: Database;
  readonly tables: readonly Table[];
  readonly from: number;
  readonly workspace?: string;
  readonly of?: typeof model;
}
/** What somebody can do. `from` keeps the IDs of two desks apart. */
export function deskOn({ of = model, from, ...place }: Desk) {
  let last = from;
  const newId = () => {
    last += 1;
    return idOf(last);
  };
  const { step, restore } = releaseOn({
    ...{ ...place, model: of, own, from: from + 500_000, newId },
    actions: { "desk.sort": names, "desk.other": names },
  });
  const sort = <T>(work: (part: PartAccess) => Promise<T>) => step(all, "desk.sort", work);
  return {
    sort,
    book: (id: string, tent: string | null, time: Time, more: object = {}) =>
      sort(({ data }) => data("booking").create({ id, tent, period: time, ...more })),
    change: (id: string, values: object, name?: string) => sort((part) => changeIn(part, id, values, name)),
    lend: (id: string, pool: string, chairs: number, time: Time, more: object = {}) =>
      sort(({ data }) => data("loan").create({ id, pool, chairs, period: time, ...more })),
    make: (name: string, values: object) => sort(({ data }) => data(name).create({ ...values })),
    move: (id: string, transition: "cancel" | "reopen") =>
      step(all, `booking.${transition}`, (part) => part.move("booking", id, transition, {})),
    remove: (name: string, id: string) => step(all, `${name}.delete`, ({ data }) => data(name).delete(id)),
    restore: (name: string, id: string) => restore(all, name, id),
  };
}

/** As code does it: it locks the record first, so that nobody else changes it in between. */
export async function changeIn({ data }: PartAccess, id: string, values: object, name = "booking"): Promise<void> {
  await data(name).get(id, { lock: true });
  await data(name).update(id, { ...values });
}

export interface Time {
  readonly start: string;
  readonly end: string | null;
}
/** From and to a full hour of a day that is still to come. */
export const hours = (from: number, to?: number): Time => ({
  start: new Date(Date.UTC(2027, 0, 10, from)).toISOString(),
  end: to === undefined ? null : new Date(Date.UTC(2027, 0, 10, to)).toISOString(),
});
/** A day that is over when the actions run. */
export const lastSummer = (from: number, to: number): Time => ({
  start: new Date(Date.UTC(2026, 7, 9, from)).toISOString(),
  end: new Date(Date.UTC(2026, 7, 9, to)).toISOString(),
});

export async function bookings(t: TestContext, of = model) {
  const { add, rows, database, others, tables } = await deletingFor(t, of);
  const takenIn = async (workspace = acme) =>
    ((await rows(workspace))["sys_taken"] ?? [])
      .map((row) => [row["record"], row["entry"], row["thing"], ...[row["starts_at"], row["ends_at"]].map(momentOf)])
      .toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return { add, rows, database, others, tables, takenIn, ...deskOn({ database: others, tables, from: 200_000, of }) };
}
/** Each driver gives a time in a form of its own. */
const momentOf = (value: unknown) =>
  value === null || value === undefined ? null : new Date(value instanceof Date ? value : String(value)).toISOString();

/** The fields of each record that does not get what it asks for, or the name of another error. */
export const refusalOf = (work: Promise<unknown>) =>
  work.then(
    () => "saved",
    (error: unknown) =>
      error instanceof TakenError
        ? Object.fromEntries(error.refused)
        : ((error as { code?: string }).code ?? String(error)),
  );
