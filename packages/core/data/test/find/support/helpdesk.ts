// A model with a field of every type, relations in both directions and a field that a plugin added.
import type { Collection, Field, Model } from "@unpublished/schema";

export const ref = (id: string) => ({ owner: "app", id });
const field = (name: string, type: string, rest: object = {}) =>
  ({ ...ref(`fld_${name}`), name, type, required: false, ...rest }) as Field;
const link = (name: string, to: string, rest: object = {}) =>
  field(name, "relation", { target: ref(`col_${to}`), global: false, onDelete: "unlink", ...rest });
const collection = (name: string, fields: Field[], pointedAtBy: Collection["pointedAtBy"] = []): Collection => ({
  ...{ ...ref(`col_${name}`), name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: false },
  ...{ fields, indexes: [], pointedAtBy },
});
export const pointing = (from: string, by: string) => ({ collection: ref(`col_${from}`), field: ref(`fld_${by}`) });
/** Those that have an order. */
export const sortable = ["integer", "number", "bigint", "decimal", "float", "boolean", "date", "time", "datetime"];
const opened = { id: "st_open", name: "opened", category: "new", effects: [] };
const ticket = collection(
  "ticket",
  [
    field("astring", "string"),
    ...sortable.map((type) => field(`a${type}`, type)),
    ...[field("priority", "enum", { options: ["low"] }), field("visit", "zonedDatetime")],
    field("status", "state", { initial: ref("st_open"), states: [opened], transitions: [] }),
    ...[field("body", "text"), field("cost", "money"), field("shift", "period"), field("photo", "file")],
    ...[link("customer", "customer"), link("devices", "customer", { many: true })],
    { ...field("csat_score", "integer"), id: "fld_score", owner: "csat" },
    { ...field("csat_label", "string"), id: "fld_label", owner: "csat" },
  ],
  [pointing("message", "ticket")],
);
export const model: Model = {
  ...{ format: 1, hash: "" },
  collections: [
    ticket,
    collection(
      "customer",
      [field("name", "string"), field("number", "number"), field("notes", "text"), link("parent", "customer")],
      [pointing("ticket", "customer"), pointing("customer", "parent")],
    ),
    collection("message", [link("ticket", "ticket"), field("sent", "datetime")]),
  ],
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
};
