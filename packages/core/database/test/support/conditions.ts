// A model with a field of each form, and what a condition on it becomes on both servers.
import assert from "node:assert/strict";
import type { Params, Plain } from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import { type Engine, tablesOf } from "@unpublished/database";
import type { Field } from "@unpublished/schema";
import { CastNode, RawNode, ValueNode } from "kysely";
import { type StoredValue, whereOf } from "../../src/conditions/conditions.ts";
import { forbiddenPart } from "../../src/transaction/transaction.ts";
import { app, collection, csat, modelOf, survey, ticket } from "../fixtures/helpdesk-model.ts";
import { builders, treeOf } from "./statements.ts";

const free = { required: false, unique: false } as const;
const link = { type: "relation", global: false, onDelete: "restrict", ...free } as const;
const fields: Field[] = [
  { ...app("fld_first"), name: "label", type: "string", max: 200, ...free }, // It was renamed: its ID says something else.
  { ...app("fld_count"), name: "count", type: "integer", ...free },
  { ...app("fld_big"), name: "big", type: "bigint", ...free },
  { ...app("fld_price"), name: "price", type: "decimal", precision: 30, scale: 4, ...free },
  { ...app("fld_rate"), name: "rate", type: "float", required: false },
  { ...app("fld_done"), name: "done", type: "boolean", required: false },
  { ...app("fld_clock"), name: "clock", type: "time", ...free },
  { ...app("fld_due"), name: "due", type: "datetime", ...free },
  { ...app("fld_fee"), name: "fee", type: "money", required: false },
  { ...app("fld_ticket"), name: "ticket", target: app("col_ticket"), ...link },
  { ...app("fld_parent"), name: "parent", target: app("col_task"), ...link },
];
export const task = collection(app("col_task"), "task", fields);
const named = (id: string, name: string) => collection(app(id), name, []);
const pointedAtBy = [{ collection: csat("col_survey"), field: csat("fld_ticket") }];
export const model = modelOf(
  task,
  { ...ticket, pointedAtBy },
  survey,
  named("col_customer", "customer"),
  named("col_team", "team"),
);
const built = tablesOf("postgres", model);
assert.ok(built.ok);
export const { tables } = built;

/** As `stored` writes them, for each server. */
export const storedFor: Record<Engine, StoredValue> = {
  postgres: (form, value) => asExpression(ValueNode.create(`${form} ${value}`)),
  mariadb(form, value) {
    const type = form === "bigint" ? "signed" : `decimal(38, ${value.split(".")[1]?.length ?? 0})`;
    const sent = ValueNode.create(`${form} ${value}`);
    return asExpression(form === "datetime" ? sent : CastNode.create(sent, RawNode.createWithSql(type)));
  },
};
const asExpression = (node: ValueNode | CastNode) => ({ expressionType: undefined, toOperationNode: () => node });

const before = {
  postgres: 'select "t"."id" from "task" as "t" where "t"."workspace_id" = $1 and ',
  mariadb: "select `t`.`id` from `task` as `t` where `t`.`workspace_id` = ? and ",
};
/** The condition alone, on the table `task` with the name `t`, and its values. */
export function textOf(engine: Engine, plain: Plain, params?: Params): [text: string, values: readonly unknown[]] {
  const condition = whereOf({ tables, collection: app("col_task"), name: "t" }, plain, storedFor[engine], params);
  const query = builders[engine].selectFrom("task as t").select("t.id").where("t.workspace_id", "=", "W");
  const { sql, parameters } = query.where(condition).compile();
  assert.equal(forbiddenPart(treeOf(query.where(condition)), engine), undefined, sql);
  assert.ok(sql.startsWith(before[engine]), sql);
  return [sql.slice(before[engine].length), parameters.slice(1)];
}
export type Written = [plain: Plain, postgres: string, mariadb: string, ...values: unknown[]];
export function check(written: Record<string, Written>, params?: Params) {
  for (const [what, [plain, postgres, mariadb, ...values]] of Object.entries(written)) {
    assert.deepEqual(textOf("postgres", plain, params), [postgres, values], what);
    assert.deepEqual(textOf("mariadb", plain, params), [mariadb, values], what);
  }
}

export type Comparison = Extract<Plain, { form: Form }>;
export const compare = (id: string, op: string, form: Form, value?: Comparison["value"]): Plain => ({
  field: app(id),
  op: op as Comparison["op"],
  form,
  ...(value === undefined ? {} : { value }),
});
export const label = (op: string, value?: Comparison["value"]) => compare("fld_first", op, "text", value);

export const ofTicket = { relation: { to: app("fld_ticket") }, collection: app("col_ticket") };
export const tasksOfTicket = {
  relation: { from: { collection: app("col_task"), field: app("fld_ticket") } },
  collection: app("col_task"),
};
