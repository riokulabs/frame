import { test } from "node:test";
import { checkedParams, type Plain } from "@unpublished/conditions";
import { paramsOf } from "@unpublished/schema";
import { app } from "../fixtures/helpdesk-model.ts";
import { type Comparison, check, compare, label, type Written } from "../support/conditions.ts";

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
    startsWith: [
      label("startsWith", "x"),
      '("t"."label" >= $2 and "t"."label" < $3)',
      "(`t`.`label` >= ? and `t`.`label` < ?)",
      ...["x", "y"],
    ],
    notStartsWith: [
      label("notStartsWith", "x"),
      '("t"."label" < $2 or "t"."label" >= $3)',
      "(`t`.`label` < ? or `t`.`label` >= ?)",
      ...["x", "y"],
    ],
  });
});

test("RFC 21 rule 30: %, _ and \\ in a value stand for themselves", () => {
  check({
    contains: [label("contains", "5%_a\\"), '"t"."label" like $2', "`t`.`label` like ?", "%5\\%\\_a\\\\%"],
  });
});

test("a text that begins with another stands before the first one behind it, also at the ends of Unicode", () => {
  const outside = ['("t"."label" < $2 or "t"."label" >= $3)', "(`t`.`label` < ? or `t`.`label` >= ?)"] as const;
  const inside = ['("t"."label" >= $2 and "t"."label" < $3)', "(`t`.`label` >= ? and `t`.`label` < ?)"] as const;
  for (const [text, end] of [
    ["\\%", "\\&"],
    ["b\ud7ff", "b\ue000"],
    ["b\uffff", "b\u{10000}"],
    ["b\u{1f600}", "b\u{1f601}"],
    ["b\u{10ffff}\u{10ffff}", "c"],
  ] as const) {
    check({
      startsWith: [label("startsWith", text), ...inside, text, end],
      notStartsWith: [label("notStartsWith", text), ...outside, text, end],
    });
  }
  const last = "\u{10ffff}";
  check({
    startsWith: [label("startsWith", last), '"t"."label" >= $2', "`t`.`label` >= ?", last],
    notStartsWith: [label("notStartsWith", last), '"t"."label" < $2', "`t`.`label` < ?", last],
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

test("RFC 21 rule 38: an amount is compared with those in its own currency", () => {
  const fee = (op: string, value: Comparison["value"]) => compare("fld_fee", op, "decimal", value);
  const amount = { amount: "100.50", currency: "EUR" };
  const params = { [checkedParams]: { most: amount } };
  const written: Record<string, Written> = {};
  for (const [op, sign] of Object.entries({ lt: "<", lte: "<=", gt: ">", gte: ">=" })) {
    written[op] = [
      fee(op, amount),
      `("t"."fee_currency" = $2 and "t"."fee_amount" ${sign} $3)`,
      `(\`t\`.\`fee_currency\` = ? and \`t\`.\`fee_amount\` ${sign} cast(? as decimal(38, 2)))`,
      ...["EUR", "decimal 100.50"],
    ];
  }
  const currency = (op: "eq" | "notIn", value: Comparison["value"]): Plain => ({
    ...{ field: { currencyOf: app("fld_fee") }, op, form: "text" },
    ...(value === undefined ? {} : { value }),
  });
  check(
    {
      ...written,
      isOther: [fee("isOther", amount), '"t"."fee_currency" <> $2', "`t`.`fee_currency` <> ?", "EUR"],
      "a param": [
        fee("lte", { param: "most" }),
        '("t"."fee_currency" = $2 and "t"."fee_amount" <= $3)',
        "(`t`.`fee_currency` = ? and `t`.`fee_amount` <= cast(? as decimal(38, 2)))",
        ...["EUR", "decimal 100.50"],
      ],
      "a param without a value": [fee("lte", { param: "none" }), "false", "false"],
      "isOther of one without a value": [fee("isOther", { param: "none" }), "false", "false"],
      "the currency": [currency("eq", "EUR"), '"t"."fee_currency" = $2', "`t`.`fee_currency` = ?", "EUR"],
      "none of two currencies": [
        currency("notIn", ["EUR", "USD"]),
        '"t"."fee_currency" not in ($2, $3)',
        "`t`.`fee_currency` not in (?, ?)",
        ...["EUR", "USD"],
      ],
    },
    params,
  );
});
