// Tickets with teams, seats and approvers, and the records of one test in memory.
import { type Access, decide, type Principal } from "@unpublished/access";
import { holds, type Item, type Loaded, type Params, type Plain } from "@unpublished/conditions";
import type { Ref, RuleRecord } from "@unpublished/contracts";
import type { Field, Model } from "@unpublished/schema";
import { action, catalog, check, collection, ids, link, modelWith, pointing, text } from "./desk.ts";

export const app = (id: string): Ref => ({ owner: "app", id });
const yesOrNo = (name: string): Field => ({
  ...{ owner: "app", id: `fld_${name}`, name, type: "boolean", required: false, unique: false },
});

/** A record with something in `gone` is deleted. */
const fields: Readonly<Record<string, readonly Field[]>> = {
  ticket: [
    ...[text("title"), text("billingNotes"), yesOrNo("confidential"), link("team", "team"), link("lead", "member")],
    link("customer", "customer"),
  ],
  customer: [text("title"), link("lead", "member")],
  message: [text("title"), link("ticket", "ticket"), link("lead", "member")],
  team: [text("name")],
  seat: [link("team", "team"), link("member", "member")],
  approver: [link("ticket", "ticket"), yesOrNo("active")],
};
const pointed: Readonly<Record<string, readonly [from: string, field: string][]>> = {
  ticket: [
    ["approver", "ticket"],
    ["message", "ticket"],
  ],
  customer: [["ticket", "customer"]],
  team: [
    ["ticket", "team"],
    ["seat", "team"],
  ],
};
export const model: Model = {
  ...modelWith(),
  collections: [
    ...Object.entries(fields).map(([name, own]) => ({
      ...collection(name, [...own, text("gone")]),
      pointedAtBy: (pointed[name] ?? []).map(([from, field]) => pointing(from, field)),
    })),
    // Of a plugin, with the same ID as the team of the app.
    collection("csat.team", [text("name", "csat")], "csat"),
  ],
};
const notGone = (): Plain => ({ field: app("fld_gone"), op: "isEmpty", form: "text" });

export interface Given {
  readonly record: RuleRecord;
  // biome-ignore lint/suspicious/noExplicitAny: which attributes there are is said by each test.
  readonly principal: any;
}

const ofMessages = [action("message.create", "collection"), action("message.update", "collection", "message")];

/** The rules of an app. Each value is an export, by its file and its name: "a.ts agent". */
export const checkIn = (values: Readonly<Record<string, unknown>>, shown: () => Plain = notGone) =>
  check(values, { model, shown, catalog: [...catalog, ...ofMessages] });
export function accessIn(values: Readonly<Record<string, unknown>>, shown?: () => Plain): Access {
  const outcome = checkIn(values, shown);
  if (!outcome.ok) {
    throw new Error(JSON.stringify(outcome.problems));
  }
  return outcome.access;
}

export type Row = Readonly<Record<string, Item | undefined>>;
export type World = Readonly<Record<string, readonly Row[]>>;

export function loaded(world: World, row: Row, params: Params): Loaded {
  const valueIn = (from: Row, { id }: Ref) => from[id.replace("fld_", "")];
  return {
    value: (field) =>
      ("id" in field ? valueIn(row, field) : "system" in field && field.system === "id" ? row["id"] : undefined) ??
      null,
    has: (way, condition) => {
      const related =
        "to" in way
          ? Object.values(world)
              .flat()
              .filter(({ id }) => id !== undefined && id === valueIn(row, way.to))
          : (world[way.from.collection.id.replace("col_", "")] ?? []).filter(
              (one) => valueIn(one, way.from.field) === row["id"],
            );
      return related.some((one) => holds(condition, loaded(world, one, params), params));
    },
  };
}

/** The names of those records that fit: by the grants and restrictions for reading, of the tickets or another collection. */
export function readable(access: Access, principals: readonly Principal[], world: World, name = "ticket") {
  const rule = access.ruleOf(principals, `${name}.read`);
  return (world[name] ?? []).flatMap((row) => {
    const record = loaded(world, row, rule.params);
    const outcome = decide({ rule, reading: "new record", record, after: "no change", fields: [] });
    // The condition for a query says the same.
    if (holds(rule.where, record, rule.params) !== outcome.ok) {
      throw new Error(`For ${row["title"]} a query gives something else than one record alone.`);
    }
    return outcome.ok ? [row["title"] ?? row["name"]] : [];
  });
}

const id = (number: number) => `0197f0c2-0000-7000-8000-${String(number).padStart(12, "0")}`;
const { ana, ben, red, blue } = ids;
const [green, left, closed] = [id(1), id(2), id(3)];
/** Ana sits in Red and Ben in Blue. Nobody sits in Green, Ana's seat in Left is deleted, and so is the team Closed. */
export const teams: World = {
  team: [
    { id: red, name: "Red" },
    { id: blue, name: "Blue" },
    { id: green, name: "Green" },
    { id: left, name: "Left" },
    { id: closed, name: "Closed", gone: "yes" },
  ],
  seat: [
    { id: id(11), team: red, member: ana },
    { id: id(12), team: blue, member: ben },
    { id: id(13), team: left, member: ana, gone: "yes" },
    { id: id(14), team: closed, member: ana },
  ],
  ticket: [
    { id: id(21), title: "of Red", team: red },
    { id: id(22), title: "of Blue", team: blue },
    { id: id(23), title: "of Green", team: green },
    { id: id(24), title: "of Left", team: left },
    { id: id(25), title: "of Closed", team: closed },
    { id: id(26), title: "of nobody" },
  ],
};
