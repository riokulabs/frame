import assert from "node:assert/strict";
import { test } from "node:test";
import type { DescribedCollection, DescribedField, Failure } from "@unpublished/sdk";
import { nextQuery, simpleQuestion } from "../src/simple-question.ts";

const eq = ["isEmpty", "eq", "in"];
const order = ["lt", "lte", "gt", "gte"];
const field = (type: DescribedField["type"], compares: readonly string[], personal = false): DescribedField => ({
  ...{ type, settings: {}, required: false, nullable: true, notEmpty: false },
  ...{ personal, compares, sorts: true },
});
/** As `runtime` describes it: a field where nobody said is personal, and a state is not. */
const ticket: DescribedCollection = {
  ...{ name: "ticket", owner: "app", plural: "tickets" },
  fields: {
    id: field("id", eq),
    version: field("integer", [...eq, ...order]),
    createdAt: field("datetime", [...eq, ...order]),
    subject: field("string", [...eq, ...order, "contains", "startsWith"]),
    note: field("text", ["isEmpty", "contains", "startsWith"]),
    size: field("integer", [...eq, ...order]),
    number: field("number", [...eq, ...order]),
    weight: field("float", ["isEmpty", ...order]),
    amount: field("decimal", [...eq, ...order]),
    open: field("boolean", ["isEmpty", "eq"]),
    status: field("state", eq),
    fee: field("money", ["isEmpty", ...order]),
    email: field("string", eq, true),
    requester: field("id", eq, true),
    "csat.score": field("integer", [...eq, ...order]),
  },
  relations: { requester: { collection: "customer", single: true } },
};

/** As `http` reads an address. */
const queryOf = (address: string) => [...new URLSearchParams(address)];
const ask = (address: string) => simpleQuestion(ticket, queryOf(address));
function questionOf(address: string) {
  const read = ask(address);
  assert.ok(read.ok, JSON.stringify(read));
  return read.question;
}
function failureOf(address: string): Failure {
  const read = ask(address);
  assert.ok(!read.ok, address);
  assert.equal(read.failure.code, "request.invalid");
  return read.failure;
}
const conditionOf = (address: string) => {
  const { where } = questionOf(address);
  return (where as { and: unknown[] }).and;
};

test("RFC 37 rules 17 and 18: everything that an address can ask becomes a question", () => {
  assert.deepEqual(questionOf(""), { from: "ticket" });
  assert.deepEqual(
    questionOf(
      "filter[status]=open&filter[createdAt][gte]=2026-12-01T00:00:00Z&select=subject,status&sort=-createdAt,id" +
        "&limit=50&offset=100&count=exact&strong=true",
    ),
    {
      from: "ticket",
      where: {
        and: [
          { field: "status", op: "eq", value: "open" },
          { field: "createdAt", op: "gte", value: "2026-12-01T00:00:00Z" },
        ],
      },
      ...{ select: ["subject", "status"], sort: ["-createdAt", "id"], limit: 50, offset: 100 },
      ...{ count: "exact", strong: true },
    },
  );
  assert.deepEqual(questionOf("after=9f2c81d4.k3Jx&strong=false"), {
    ...{ from: "ticket", after: "9f2c81d4.k3Jx", strong: false },
  });
});

test("RFC 37 rule 18: `in` stands once for each value, also for one with a comma, and `isEmpty` says yes or no", () => {
  assert.deepEqual(conditionOf("filter[subject][in]=a,b&filter[subject][in]=&filter[subject][in]=c"), [
    { field: "subject", op: "in", value: ["a,b", "", "c"] },
  ]);
  assert.deepEqual(conditionOf("filter[size][in]=1"), [{ field: "size", op: "in", value: [1] }]);
  assert.deepEqual(conditionOf("filter[size][isEmpty]=true&filter[note][isEmpty]=false"), [
    { field: "size", op: "isEmpty" },
    { not: { field: "note", op: "isEmpty" } },
  ]);
});

const wrongWhole = ["+1", "01", "1.0", "-0", "", "abc", " 1", "1e3", "0x1", "9007199254740993"];
const values: [name: string, right: [text: string, value: unknown][], wrong: string[]][] = [
  [
    "filter[open]",
    [
      ["true", true],
      ["false", false],
    ],
    ["1", "", "TRUE", "yes"],
  ],
  [
    "filter[size]",
    [
      ["0", 0],
      ["-1", -1],
      ["25", 25],
    ],
    wrongWhole,
  ],
  ["filter[number]", [["7", 7]], wrongWhole],
  ["filter[version]", [["7", 7]], wrongWhole],
  ["filter[csat.score]", [["7", 7]], wrongWhole],
  [
    "filter[weight][gt]",
    [
      ["2.5", 2.5],
      ["-1e3", -1000],
      ["0", 0],
    ],
    ["+1", "01", ".5", "1.", "", "NaN", "1e999"],
  ],
  [
    "filter[amount]",
    [
      ["1.50", "1.50"],
      ["01", "01"],
    ],
    [],
  ],
  [
    "filter[subject]",
    [
      ["", ""],
      ["true", "true"],
      ["é&,", "é&,"],
    ],
    [],
  ],
  ["filter[status]", [["open", "open"]], []],
  ["filter[size][isEmpty]", [], ["1", "", "0"]],
];
for (const [name, right, wrong] of values) {
  test(`RFC 37 rule 20: a value of ${name} gets its type, or is refused without being shown`, () => {
    for (const [text, value] of right) {
      const [condition] = conditionOf(`${name}=${encodeURIComponent(text)}`) as { value: unknown }[];
      assert.strictEqual(condition?.value, value, text);
    }
    for (const text of wrong) {
      const failure = failureOf(`${name}=${encodeURIComponent(text)}`);
      assert.deepEqual(failure.fields, [name], text);
    }
  });
}

test("RFC 37 rule 20: limit and offset are whole numbers, and strong is true or false", () => {
  for (const name of ["limit", "offset"]) {
    for (const text of wrongWhole) {
      assert.deepEqual(failureOf(`${name}=${encodeURIComponent(text)}`), {
        code: "request.invalid",
        message: `The question in the address cannot be used: ${name}`,
        fields: [name],
        faults: [{ field: name, expected: "a whole number, such as 25" }],
      });
    }
  }
  assert.deepEqual(failureOf("strong=1").faults, [{ field: "strong", expected: "true or false" }]);
  // How large it may be, `find` says.
  assert.equal(questionOf("limit=201").limit, 201);
});

const document = "send the question as a document, with QUERY, or with POST and .query behind the address";
const field1 = `a field of this collection. For one of a related record, ${document}`;
const open = `a field that is not personal, because addresses are kept in logs. For this one, ${document}`;
const known = "one of these: filter[<field>], select, sort, limit, after, offset, count, strong";
const refused: [address: string, name: string, expected: string][] = [
  ["fliter[status]=s3cret", "fliter[status]", known],
  ["filter=s3cret", "filter", known],
  ["filter[]=s3cret", "filter[]", known],
  ["filter[status][eq][x]=s3cret", "filter[status][eq][x]", known],
  ["from=s3cret", "from", known],
  ["include=s3cret", "include", known],
  ["limit=1&limit=1", "limit", "this only once"],
  ["filter[status]=s3cret&filter[status]=s3cret", "filter[status]", "this only once"],
  ["filter[status]=s3cret&filter[status][eq]=s3cret", "filter[status][eq]", "this only once"],
  ["select=", "select", "names of fields, with a comma between them"],
  ["sort=", "sort", "names of fields, with a comma between them"],
  ["filter[nothing]=s3cret", "filter[nothing]", field1],
  ["filter[toString]=s3cret", "filter[toString]", field1],
  ["filter[requester.name]=s3cret", "filter[requester.name]", field1],
  ["filter[fee.currency]=s3cret", "filter[fee.currency]", field1],
  ["filter[fee][gt]=s3cret", "filter[fee][gt]", `a field that is no money. For this one, ${document}`],
  ["filter[fee][isEmpty]=true", "filter[fee][isEmpty]", `a field that is no money. For this one, ${document}`],
  ["filter[email]=s3cret", "filter[email]", open],
  ["filter[email][isEmpty]=true", "filter[email][isEmpty]", open],
  ["filter[requester]=s3cret", "filter[requester]", open],
  ["filter[note]=s3cret", "filter[note]", "one of these comparisons: isEmpty, contains, startsWith"],
  ["filter[size][like]=s3cret", "filter[size][like]", "one of these comparisons: isEmpty, eq, in, lt, lte, gt, gte"],
  ["filter[size][in]=1&filter[size][in]=s3cret", "filter[size][in]", "a whole number, such as 25"],
];
for (const [address, name, expected] of refused) {
  test(`RFC 37 rules 17 to 21: ?${address} is refused with its place, and no value is shown`, () => {
    const failure = failureOf(address);
    assert.deepEqual([failure.fields, failure.faults], [[name], [{ field: name, expected }]]);
    assert.ok(!JSON.stringify(failure).includes("s3cret"));
  });
}

test("RFC 37 rule 18: ten filters pass, eleven do not, and `in` with several values counts as one", () => {
  const ops = ["eq", "in", "lt", "lte", "gt", "gte"];
  const all = [...ops.map((op) => `filter[size][${op}]=1`), ...ops.map((op) => `filter[number][${op}]=1`)];
  const ten = [...all.slice(0, 10), "filter[size][in]=2", "filter[size][in]=3"].join("&");
  assert.equal(conditionOf(ten).length, 10);
  assert.deepEqual(failureOf(all.slice(0, 11).join("&")).faults, [
    { field: "filter", expected: `at most 10 filters. For more, ${document}` },
  ]);
});

test("all mistakes come at once, 20 at most, and a long name is cut", () => {
  assert.deepEqual(failureOf("filter[size]=a&limit=abc&fliter=1").fields, ["limit", "fliter", "filter[size]"]);
  const many = failureOf(Array.from({ length: 21 }, (_, at) => `x${at}=1`).join("&"));
  assert.deepEqual([many.faults?.length, many.fields?.length, many.more], [20, 20, true]);
  assert.equal("more" in failureOf("x=1"), false);
  assert.deepEqual(failureOf(`${"x".repeat(5000)}=1`).fields, ["x".repeat(100)]);
});

test("RFC 37 rule 22: what `find` refuses has the names from the address", () => {
  const read = ask("filter[status]=opne&filter[size][in]=1&select=a,b&sort=a&limit=201");
  assert.ok(read.ok);
  const places = ["where.and[0].value", "where.and[1].value[0]", "select[0]", "select[1]", "sort[0]", "limit"];
  const faults = places.map((place) => ({ field: place, expected: "something else" }));
  const names = ["filter[status]", "filter[size][in]", "select", "select", "sort", "limit"];
  const unique = [...new Set(names)];
  const message = `The question in the address cannot be used: ${unique.join(", ")}`;
  const expected = { message, fields: unique, faults: names.map((name) => ({ ...faults[0], field: name })) };
  assert.deepEqual(read.asInAddress({ code: "input.invalid", message: places.join(), faults, more: true }), {
    ...{ code: "request.invalid", ...expected, more: true },
  });
  // Nobody said what they have to be, so there are no faults.
  assert.deepEqual(read.asInAddress({ code: "input.invalid", fields: places }), {
    ...{ code: "request.invalid", message, fields: unique },
  });
  // Another code stays, and so does everything of a failure that names fields and no places.
  assert.deepEqual(read.asInAddress({ code: "data.query_too_large", message: "limit", fields: ["limit"] }), {
    ...{ code: "data.query_too_large", fields: ["limit"] },
    message: "The question in the address cannot be used: limit",
  });
  const denied = { code: "access.field_not_readable", message: "You may not read size.", fields: ["size"] };
  assert.deepEqual(read.asInAddress(denied), denied);
});

test("RFC 37 rule 22: the next page is asked for with the same question", () => {
  const query: [string, string][] = [
    ...([
      ["filter[subject][in]", "a&b,c=é +"],
      ["filter[subject][in]", "ü"],
    ] as [string, string][]),
    ...([
      ["offset", "25"],
      ["limit", "25"],
      ["after", "old"],
    ] as [string, string][]),
  ];
  const next = nextQuery(query, "9f2c.k3+J");
  assert.match(next, /^[\w%.&=()!'*~-]+$/);
  assert.deepEqual(queryOf(next), [query[0], query[1], ["limit", "25"], ["after", "9f2c.k3+J"]]);
  assert.deepEqual(questionOf(next), {
    from: "ticket",
    where: { and: [{ field: "subject", op: "in", value: ["a&b,c=é +", "ü"] }] },
    ...{ limit: 25, after: "9f2c.k3+J" },
  });
});
