// Customers, tickets and tasks with a field of each form. Two workspaces have the same IDs and other values, so a
// condition that looks into the other one gives another answer.
import assert from "node:assert/strict";
import type { Item } from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import type { Engine, Pool } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { callsOf, stored } from "../../src/transaction/transaction.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import type { Pick } from "./generated-ties.ts";

export type Link = "ticket" | "customer";
export type Name = Link | "task";
export interface Row {
  readonly id: string;
  /** By the ID of the field. Null is an empty field. */
  readonly values: Readonly<Record<string, Item | null>>;
  readonly links: Readonly<Partial<Record<Link, Row | null>>>;
  /** Of a ticket: the customers in its field with several links. */
  readonly watchers: readonly Row[];
}
export type World = Readonly<Record<Name, readonly Row[]>>;

export const names: readonly Name[] = ["customer", "ticket", "task"];
/** A ticket links to a customer, and a task to a ticket and to a customer of its own. A ticket has several `watchers` too. */
export const links: Readonly<Record<Name, readonly Link[]>> = {
  customer: [],
  ticket: ["customer"],
  task: ["ticket", "customer"],
};
export const col = (name: Name) => app(`col_${name}`);
export const fld = (name: string) => app(`fld_${name}`);

type Order = readonly (readonly Item[])[];
interface Written {
  readonly form: Form;
  readonly type: object;
  /** Its values in their order, written by hand. Those in one list are the same value. */
  readonly order: Order;
  /** Values to compare with that the column itself cannot have. */
  readonly tooFine?: readonly Item[];
}
const texts = [
  ...["", "%", "100%", "B", "Key", "\\", "a", "a ", "a_b", "ab", "e", "key", "key ", "k\u00e9y"],
  ...["\u00c9", "\u00e9", "\uff5e", "\u{1f600}", "\u{1f600}a"],
].map((one) => [one]);
/** What counts for a comparison without capital letters and accents, written by hand. Any other text stays as it is. */
const small: Readonly<Record<string, string>> = {
  ...{ B: "b", Key: "key", "k\u00e9y": "key", "\u00c9": "e", "\u00e9": "e" },
};
export const smallOf = (text: string): string => small[text] ?? text;
const nines = "9".repeat(26);
/** By the name of the field. The neighbours at the upper ends are the same as a `double`. */
export const written: Readonly<Record<string, Written>> = {
  name: { form: "text", type: { type: "string", max: 200 }, order: texts },
  note: { form: "text", type: { type: "text" }, order: texts },
  count: {
    ...{ form: "integer", type: { type: "integer" } },
    order: [[-10], [-9], [0, -0], [9], [10], [Number.MAX_SAFE_INTEGER - 1], [Number.MAX_SAFE_INTEGER]],
  },
  rate: { form: "float", type: { type: "float" }, order: [[-1.5], [0, -0], [1e-7], [0.1], [2.5], [1e300]] },
  big: {
    ...{ form: "bigint", type: { type: "bigint" } },
    order: [
      ...[["-9223372036854775808"], ["-10"], ["-9"], ["0"], ["9"], ["10"], ["9007199254740992"], ["9007199254740993"]],
      ...[["9223372036854775806"], ["9223372036854775807"]],
    ],
  },
  price: {
    ...{ form: "decimal", type: { type: "decimal", precision: 30, scale: 4 } },
    order: [
      ...[["-10"], ["-9.5", "-9.50"], ["0", "0.00"], ["0.00001"], ["9"], ["10", "10.0"], ["12.3456"], ["12.34561"]],
      ...[[`${nines}.9998`], [`${nines}.9999`], [`${nines}.999900000001`]],
    ],
    tooFine: ["0.00001", "12.34561", `${nines}.999900000001`],
  },
  done: { form: "boolean", type: { type: "boolean" }, order: [[false], [true]] },
  day: { form: "date", type: { type: "date" }, order: [["1999-12-31"], ["2026-01-02"], ["2026-12-22"]] },
  clock: { form: "time", type: { type: "time" }, order: [["09:59:59"], ["10:00:00"], ["23:00:00"]] },
  due: {
    ...{ form: "datetime", type: { type: "datetime" } },
    order: [
      ["2026-12-22T09:00:00.999Z"],
      ["2026-12-22T10:00:00Z", "2026-12-22T10:00:00.000Z"],
      ["2026-12-22T10:00:00.05Z", "2026-12-22T10:00:00.050Z"],
      ["2026-12-22T10:00:00.5Z", "2026-12-22T10:00:00.500Z"],
    ],
  },
  /** By its moment. The time on the wall is the same for all, so that nothing goes by it. */
  visit: {
    ...{ form: "datetime", type: { type: "zonedDatetime" } },
    order: [["2027-02-28T23:00:00Z"], ["2027-03-01T07:00:00Z", "2027-03-01T07:00:00.000Z"], ["2027-03-01T13:00:00Z"]],
  },
};
export const amounts: Order = [
  ["-9.50"],
  ["0"],
  ["9"],
  ["100", "100.00"],
  ["999999999999999.9998"],
  ["999999999999999.9999"],
];
export const currencies = ["EUR", "KWD", "USD"];

/** Beside `fee`, `shown` and the links. */
export const fieldsOf = (name: Name): readonly string[] => (name === "task" ? Object.keys(written) : ["name"]);

const free = { required: false, unique: false };
const fieldOf = (name: string, type: object) => ({ ...fld(name), name, ...type, ...free }) as Field;
const watchers = {
  ...{ ...fld("watchers"), name: "watchers", type: "relation", many: true },
  ...{ target: col("customer"), global: false, onDelete: "restrict" },
} as Field;
export const model = modelOf(
  ...names.map((name) =>
    collection(col(name), name, [
      ...fieldsOf(name).map((field) => fieldOf(field, written[field]?.type ?? {})),
      ...[fieldOf("fee", { type: "money" }), fieldOf("shown", { type: "boolean" })],
      ...links[name].map((link) =>
        fieldOf(link, { type: "relation", target: col(link), global: false, onDelete: "restrict" }),
      ),
      ...(name === "ticket" ? [watchers] : []),
    ]),
  ),
);
export function tablesFor(engine: Engine) {
  const built = tablesOf(engine, model);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
}

/** The ID of the record with this number in its list. Every workspace has the same ones. */
export const idOf = (name: Name, number: number) =>
  `019b0000-0000-7000-8000-${`${names.indexOf(name) + 1}${String(number).padStart(4, "0")}`.padStart(12, "0")}`;

export function worldFrom(pick: Pick): World {
  const amount = () => ({ amount: `${pick(pick(amounts))}`, currency: pick(currencies) });
  const valueFor = (field: string) => {
    const { order = [], tooFine = [] } = written[field] ?? {};
    return pick([null, ...Array(6).fill(pick(pick(order.filter(([one]) => !tooFine.includes(one ?? "")))))]);
  };
  const several = (name: Name, count: number, to: Partial<Record<Link, readonly Row[]>>): readonly Row[] =>
    Array.from({ length: count }, (_, number) => ({
      id: idOf(name, number),
      values: {
        ...Object.fromEntries(fieldsOf(name).map((field) => [`fld_${field}`, valueFor(field)])),
        fld_fee: pick([null, amount(), amount(), amount()]),
        fld_shown: pick([true, true, true, false, null]),
      },
      links: Object.fromEntries(Object.entries(to).map(([link, rows]) => [link, pick([null, ...rows, ...rows])])),
      watchers: name === "ticket" ? pick([[], [pick(customer)], customer.filter(() => pick([true, false]))]) : [],
    }));
  let customer: readonly Row[] = [];
  customer = several("customer", 6, {});
  const ticket = several("ticket", 12, { customer });
  return { customer, ticket, task: several("task", 40, { ticket, customer }) };
}

const visitAt = (moment: string | null) => ({
  ...(moment !== null && { visit_local: "2027-03-01 08:00:00", visit_zone: "Europe/Berlin" }),
  visit_utc: stored("datetime", moment),
});
const columnsOf = ({ id, values, links: to }: Row) => {
  const columns: Record<string, unknown> = { id, version: 1, edit_version: 1 };
  for (const [field, value] of Object.entries(values)) {
    const name = field.slice("fld_".length);
    const form = written[name]?.form;
    if (typeof value === "object" && value !== null) {
      columns.fee_amount = stored("decimal", value.amount);
      columns.fee_currency = value.currency;
    } else if (name === "visit") {
      Object.assign(columns, visitAt(value as string | null));
    } else if (name !== "fee") {
      const goesThrough = form === "bigint" || form === "decimal" || form === "datetime";
      columns[name] = goesThrough ? stored(form, value as string | null) : value;
    }
  }
  for (const [link, row] of Object.entries(to)) {
    columns[`${link}_id`] = row?.id ?? null;
  }
  return columns;
};

/** Makes the tables without their foreign keys, so that a test can also save what the framework would refuse. */
export async function fill(engine: Engine, pool: Pool, worlds: Readonly<Record<string, World>>): Promise<void> {
  const loose = tablesFor(engine).map((table) => ({ ...table, keys: table.keys.filter(({ kind }) => kind !== "fk") }));
  const foldsOf = (name: Name) =>
    loose.find(({ folds, collection: { id } }) => folds !== undefined && id === col(name).id)?.name ?? "";
  const linkTable = loose.find(({ links: of }) => of?.id === watchers.id)?.name ?? "";
  await pool.use(async (connection) => {
    for (const statement of createStatements(engine, loose)) {
      await connection.query(statement, []);
    }
  });
  const now = stored("datetime", "2026-12-23T10:00:00Z");
  for (const [workspace, world] of Object.entries(worlds)) {
    await callsOf(engine, pool).transaction(workspace, async ({ run, build }) => {
      for (const name of names) {
        for (const row of world[name]) {
          const columns = { workspace_id: workspace, created_at: now, updated_at: now, ...columnsOf(row) };
          await run(build.insertInto(name).values(columns));
          const text = row.values.fld_name;
          const folded = { name: typeof text === "string" ? smallOf(text) : null };
          await run(build.insertInto(foldsOf(name)).values({ workspace_id: workspace, id: row.id, ...folded }));
        }
      }
      const watched = world.ticket.flatMap((row) => row.watchers.map(({ id }) => ({ record: row.id, target: id })));
      if (watched.length > 0) {
        await run(build.insertInto(linkTable).values(watched.map((link) => ({ workspace_id: workspace, ...link }))));
      }
    });
  }
}
