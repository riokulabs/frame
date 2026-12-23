import assert from "node:assert/strict";
import { test } from "node:test";
import { type Item, type Params, type Plain, plainOf } from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import { type Engine, tablesOf } from "@unpublished/database";
import { type Field, paramsOf, readCondition } from "@unpublished/schema";
import { CastNode, RawNode, ValueNode } from "kysely";
import { type StoredValue, whereOf } from "../../src/conditions/conditions.ts";
import { forbiddenPart } from "../../src/transaction/transaction.ts";
import { app, collection, csat, modelOf, survey, ticket } from "../fixtures/helpdesk-model.ts";
import { builders, treeOf } from "../support/statements.ts";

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
const task = collection(app("col_task"), "task", fields);
const named = (id: string, name: string) => collection(app(id), name, []);
const pointedAtBy = [{ collection: csat("col_survey"), field: csat("fld_ticket") }];
const model = modelOf(
  task,
  { ...ticket, pointedAtBy },
  survey,
  named("col_customer", "customer"),
  named("col_team", "team"),
);
const built = tablesOf("postgres", model);
assert.ok(built.ok);
const { tables } = built;

/** As `stored` writes them, for each server. */
const storedFor: Record<Engine, StoredValue> = {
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
function textOf(engine: Engine, plain: Plain, params?: Params): [text: string, values: readonly unknown[]] {
  const condition = whereOf({ tables, collection: app("col_task"), name: "t" }, plain, storedFor[engine], params);
  const query = builders[engine].selectFrom("task as t").select("t.id").where("t.workspace_id", "=", "W");
  const { sql, parameters } = query.where(condition).compile();
  assert.equal(forbiddenPart(treeOf(query.where(condition)), engine), undefined, sql);
  assert.ok(sql.startsWith(before[engine]), sql);
  return [sql.slice(before[engine].length), parameters.slice(1)];
}
type Written = [plain: Plain, postgres: string, mariadb: string, ...values: unknown[]];
function check(written: Record<string, Written>, params?: Params) {
  for (const [what, [plain, postgres, mariadb, ...values]] of Object.entries(written)) {
    assert.deepEqual(textOf("postgres", plain, params), [postgres, values], what);
    assert.deepEqual(textOf("mariadb", plain, params), [mariadb, values], what);
  }
}

type Comparison = Extract<Plain, { form: Form }>;
const compare = (id: string, op: string, form: Form, value?: Comparison["value"]): Plain => ({
  field: app(id),
  op: op as Comparison["op"],
  form,
  ...(value === undefined ? {} : { value }),
});
const label = (op: string, value?: Comparison["value"]) => compare("fld_first", op, "text", value);

test("RFC 21 rules 20 and 27: each comparison and its opposite, with the value apart from the text", () => {
  check({
    isEmpty: [label("isEmpty"), '"t"."label" is null', "`t`.`label` is null"],
    isPresent: [label("isPresent"), '"t"."label" is not null', "`t`.`label` is not null"],
    eq: [label("eq", "x' or 1"), '"t"."label" = $2', "`t`.`label` = ?", "x' or 1"],
    ne: [label("ne", "x"), '"t"."label" <> $2', "`t`.`label` <> ?", "x"],
    lt: [label("lt", "x"), '"t"."label" < $2', "`t`.`label` < ?", "x"],
    lte: [label("lte", "x"), '"t"."label" <= $2', "`t`.`label` <= ?", "x"],
    gt: [label("gt", "x"), '"t"."label" > $2', "`t`.`label` > ?", "x"],
    gte: [label("gte", "x"), '"t"."label" >= $2', "`t`.`label` >= ?", "x"],
    in: [label("in", ["x", "y"]), '"t"."label" in ($2, $3)', "`t`.`label` in (?, ?)", "x", "y"],
    notIn: [label("notIn", ["x", "y"]), '"t"."label" not in ($2, $3)', "`t`.`label` not in (?, ?)", "x", "y"],
    contains: [label("contains", "x"), '"t"."label" like $2', "`t`.`label` like ?", "%x%"],
    notContains: [label("notContains", "x"), '"t"."label" not like $2', "`t`.`label` not like ?", "%x%"],
    startsWith: [label("startsWith", "x"), '"t"."label" like $2', "`t`.`label` like ?", "x%"],
    notStartsWith: [label("notStartsWith", "x"), '"t"."label" not like $2', "`t`.`label` not like ?", "x%"],
  });
});

test("RFC 21 rule 30: %, _ and \\ in a value stand for themselves", () => {
  check({
    contains: [label("contains", "5%_a\\"), '"t"."label" like $2', "`t`.`label` like ?", "%5\\%\\_a\\\\%"],
    startsWith: [label("startsWith", "\\%"), '"t"."label" like $2', "`t`.`label` like ?", "\\\\\\%%"],
  });
});

test("RFC 21 rule 29: bigint, decimal and datetime go through `stored`, with their form, also in a list", () => {
  const big = (op: string, value: string | string[]) => compare("fld_big", op, "bigint", value);
  const price = (op: string, value: string | string[]) => compare("fld_price", op, "decimal", value);
  check({
    bigint: [big("gt", "9"), '"t"."big" > $2', "`t`.`big` > cast(? as signed)", "bigint 9"],
    "bigint in a list": [
      ...[big("in", ["8", "9"]), '"t"."big" in ($2, $3)'],
      ...["`t`.`big` in (cast(? as signed), cast(? as signed))", "bigint 8", "bigint 9"],
    ] as Written,
    decimal: [price("ne", "1.50"), '"t"."price" <> $2', "`t`.`price` <> cast(? as decimal(38, 2))", "decimal 1.50"],
    "decimal in a list": [
      ...[price("notIn", ["1.5", "2"]), '"t"."price" not in ($2, $3)'],
      ...["`t`.`price` not in (cast(? as decimal(38, 1)), cast(? as decimal(38, 0)))", "decimal 1.5", "decimal 2"],
    ] as Written,
    datetime: [
      compare("fld_due", "lt", "datetime", "2026-12-23T10:00:00Z"),
      ...(['"t"."due" < $2', "`t`.`due` < ?", "datetime 2026-12-23T10:00:00Z"] as const),
    ],
    "a system field": [
      { field: { system: "createdAt" }, op: "gte", form: "datetime", value: "2026-12-23T10:00:00Z" },
      ...(['"t"."created_at" >= $2', "`t`.`created_at` >= ?", "datetime 2026-12-23T10:00:00Z"] as const),
    ],
  });
});

test("RFC 21 rule 27: every other form is sent as it is", () => {
  check({
    integer: [compare("fld_count", "eq", "integer", 3), '"t"."count" = $2', "`t`.`count` = ?", 3],
    float: [compare("fld_rate", "lt", "float", 0.5), '"t"."rate" < $2', "`t`.`rate` < ?", 0.5],
    boolean: [compare("fld_done", "eq", "boolean", false), '"t"."done" = $2', "`t`.`done` = ?", false],
    time: [compare("fld_clock", "eq", "time", "10:00:00"), '"t"."clock" = $2', "`t`.`clock` = ?", "10:00:00"],
    relation: [compare("fld_ticket", "eq", "id", "T"), '"t"."ticket_id" = $2', "`t`.`ticket_id` = ?", "T"],
    "an amount that is empty": [
      compare("fld_fee", "isEmpty", "decimal"),
      ...(['"t"."fee_amount" is null', "`t`.`fee_amount` is null"] as const),
    ],
  });
});

test("RFC 21 rule 31: and, or, and what is empty", () => {
  const [a, b] = [label("eq", "a"), label("eq", "b")];
  check({
    and: [
      { and: [a, b] },
      ...(['("t"."label" = $2 and "t"."label" = $3)', "(`t`.`label` = ? and `t`.`label` = ?)", "a", "b"] as const),
    ],
    "or with an and in it": [
      { or: [a, { and: [b, label("isPresent")] }] },
      '("t"."label" = $2 or ("t"."label" = $3 and "t"."label" is not null))',
      "(`t`.`label` = ? or (`t`.`label` = ? and `t`.`label` is not null))",
      ...["a", "b"],
    ],
    "one part": [{ or: [a] }, '"t"."label" = $2', "`t`.`label` = ?", "a"],
    "an empty and": [{ and: [] }, "true", "true"],
    "an empty or": [{ or: [] }, "false", "false"],
    "in an empty list": [label("in", []), "false", "false"],
    "not in an empty list": [label("notIn", []), '"t"."label" is not null', "`t`.`label` is not null"],
  });
});

test("RFC 21 rules 7 and 21: a param with a value, without one, and with an empty list", () => {
  const known = { word: { type: "string", list: false }, words: { type: "string", list: true } } as const;
  const { params } = paramsOf(known, "access", { word: "50%", words: [] });
  const none = paramsOf(known, "access", {}).params;
  const [word, words] = [{ param: "word" }, { param: "words" }];
  check(
    {
      eq: [label("eq", word), '"t"."label" = $2', "`t`.`label` = ?", "50%"],
      contains: [label("contains", word), '"t"."label" like $2', "`t`.`label` like ?", "%50\\%%"],
      in: [label("in", words), "false", "false"],
      notIn: [label("notIn", words), '"t"."label" is not null', "`t`.`label` is not null"],
      isMissing: [{ isMissing: "word" }, "false", "false"],
      "isMissing of an empty list": [{ isMissing: "words" }, "false", "false"],
    },
    params,
  );
  for (const without of [none, undefined]) {
    const missing: Record<string, Written> = { isMissing: [{ isMissing: "word" }, "true", "true"] };
    for (const op of ["eq", "ne", "lt", "gte", "contains", "notContains", "startsWith", "notStartsWith"]) {
      missing[op] = [label(op, word), "false", "false"];
    }
    check(
      { ...missing, in: [label("in", words), "false", "false"], notIn: [label("notIn", words), "false", "false"] },
      without,
    );
  }
  check({ "a name of every object": [{ isMissing: "constructor" }, "true", "true"] }, params);
});

const ofTicket = { relation: { to: app("fld_ticket") }, collection: app("col_ticket") };
const tasksOfTicket = {
  relation: { from: { collection: app("col_task"), field: app("fld_ticket") } },
  collection: app("col_task"),
};

test("RFC 21 rules 27 and 28: a relation both ways, each table tied to the workspace of the one around it", () => {
  const open: Plain = { field: app("fld_status"), op: "eq", form: "text", value: "st_open" };
  check({
    "a relation field": [
      { ...ofTicket, some: open },
      'exists (select "sys_r1"."id" from "ticket" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."id" = "t"."ticket_id" and "sys_r1"."status" = $2)',
      "exists (select `sys_r1`.`id` from `ticket` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`id` = `t`.`ticket_id` and `sys_r1`.`status` = ?)",
      "st_open",
    ],
    "from the other side": [
      {
        relation: { from: { collection: app("col_task"), field: app("fld_parent") } },
        ...{ collection: app("col_task"), none: { and: [] } },
      },
      'not exists (select "sys_r1"."id" from "task" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."parent_id" = "t"."id" and true)',
      "not exists (select `sys_r1`.`id` from `task` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`parent_id` = `t`.`id` and true)",
    ],
  });
});

test("RFC 21 rule 28: three relations deep and back to the start, and beside each other, every table has its own name", () => {
  const deep: Plain = { ...ofTicket, some: { ...tasksOfTicket, none: { ...ofTicket, some: { and: [] } } } };
  check({
    deep: [
      deep,
      'exists (select "sys_r1"."id" from "ticket" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."id" = "t"."ticket_id" and not exists (select "sys_r2"."id" from "task" as "sys_r2" ' +
        'where "sys_r2"."workspace_id" = "sys_r1"."workspace_id" and "sys_r2"."ticket_id" = "sys_r1"."id" ' +
        'and exists (select "sys_r3"."id" from "ticket" as "sys_r3" where "sys_r3"."workspace_id" = ' +
        '"sys_r2"."workspace_id" and "sys_r3"."id" = "sys_r2"."ticket_id" and true)))',
      "exists (select `sys_r1`.`id` from `ticket` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`id` = `t`.`ticket_id` and not exists (select `sys_r2`.`id` from `task` as `sys_r2` " +
        "where `sys_r2`.`workspace_id` = `sys_r1`.`workspace_id` and `sys_r2`.`ticket_id` = `sys_r1`.`id` " +
        "and exists (select `sys_r3`.`id` from `ticket` as `sys_r3` where `sys_r3`.`workspace_id` = " +
        "`sys_r2`.`workspace_id` and `sys_r3`.`id` = `sys_r2`.`ticket_id` and true)))",
    ],
  });
  const [beside] = textOf("postgres", { or: [deep, { ...ofTicket, some: { and: [] } }] });
  assert.deepEqual(beside.match(/(?<= as )"\w+"/g), ['"sys_r1"', '"sys_r2"', '"sys_r3"', '"sys_r4"']);
});

test("RFC 21: a condition from outside, all the way to its text", () => {
  const read = (kind: "filter" | "access", input: unknown) => {
    const outcome = readCondition(model, app("col_ticket"), input, { kind });
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const plain = plainOf(outcome.checked, () => ({ and: [] }));
    const at = { tables, collection: app("col_ticket"), name: "ticket" };
    const query = builders.postgres.selectFrom("ticket").select("id");
    const { sql, parameters } = query.where(whereOf(at, plain, storedFor.postgres)).compile();
    return [sql.replace(/^.*? where /, ""), parameters];
  };
  const subject = { not: { field: "subject", op: "eq", value: "x" } };
  assert.deepEqual(read("access", subject), ['"ticket"."subject" <> $1', ["x"]]);
  assert.deepEqual(read("filter", subject), ['("ticket"."subject" <> $1 or "ticket"."subject" is null)', ["x"]]);
  assert.deepEqual(read("access", { relation: "csat.survey.ticket", some: { field: "score", op: "gte", value: 4 } }), [
    'exists (select "sys_r1"."id" from "csat__survey" as "sys_r1" where "sys_r1"."workspace_id" = ' +
      '"ticket"."workspace_id" and "sys_r1"."ticket_id" = "ticket"."id" and (true and "sys_r1"."score" >= $1))',
    [4],
  ]);
});

test("RFC 21 rules 27 and 32: what it does not know throws a TypeError, and is never left out", () => {
  const amount = { amount: "100", currency: "EUR" } as unknown as Item;
  const { params } = paramsOf({ word: { type: "string", list: false } }, "access", { word: "x" });
  const wrong: Record<string, unknown> = {
    "an amount": compare("fld_fee", "lte", "decimal", amount),
    isOther: compare("fld_fee", "isOther", "decimal", amount),
    "isOther of a param without a value": compare("fld_fee", "isOther", "decimal", { param: "none" }),
    currencyOf: { field: { currencyOf: app("fld_fee") }, op: "eq", form: "text", value: "EUR" },
    "another operator": label("toString", "x"),
    "another part": { not: label("eq", "x") },
    "no value": label("eq"),
    "no list": label("in", "x"),
    "a list": label("eq", ["x"]),
    "null in a list": label("in", [null as unknown as Item]),
    "a number for a text": label("eq", 1),
    "a text for a number": compare("fld_count", "eq", "integer", "1"),
    "a part of another form": compare("fld_first", "eq", "id", "x"),
    "a field of another collection": compare("fld_subject", "eq", "text", "x"),
    "a field of a plugin with the same ID": { field: csat("fld_first"), op: "eq", form: "text", value: "x" },
    "another collection": { relation: { to: app("fld_ticket") }, collection: app("col_none"), some: { and: [] } },
    "neither some nor none": { ...ofTicket, every: { and: [] } },
  };
  for (const [what, part] of Object.entries(wrong)) {
    // Beside something that decides alone: it must be noticed all the same.
    for (const plain of [{ and: [{ or: [] }, part] }, { or: [{ and: [] }, part] }] as Plain[]) {
      assert.throws(() => textOf("postgres", plain, params), TypeError, what);
    }
  }
  const at = { tables, collection: app("col_task"), name: "sys_r1" };
  assert.throws(() => whereOf(at, { and: [] }, storedFor.postgres), TypeError);
});
