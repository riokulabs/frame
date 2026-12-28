// RFC 58, "What a request may cost the database": a statement is built and checked once for each form, and no value of it is
// kept.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type JoinBuilder, sql } from "kysely";
import { columnAs, formOf } from "../../src/transaction/form.ts";
import { checkFor } from "../../src/transaction/kept.ts";
import { checkedStatement, stored } from "../../src/transaction/transaction.ts";
import { untied } from "../support/no-ties.ts";
import { type Builder, builders, type Statement, treeOf } from "../support/statements.ts";
import { acme, birch, own, tied } from "../support/ties.ts";

const engines = ["postgres", "mariadb"] as const;
type Engine = (typeof engines)[number];
type Given = Parameters<ReturnType<typeof checkFor>>[0];
const from = (tree: unknown) => ({ toOperationNode: () => tree }) as unknown as Given;
const given = (statement: Statement) => from(treeOf(statement));

function counting(engine: Engine) {
  let built = 0;
  const check = checkFor(engine, "kept", () => {
    built += 1;
  });
  return { check, built: () => built };
}
const ticket = (build: Builder) => build.selectFrom("ticket").select("id").where("workspace_id", "=", acme);

test("the same statement is built once, and has the text and the values of one that is built anew", () => {
  for (const engine of engines) {
    for (const [what, statement] of Object.entries(tied(builders[engine]))) {
      const { check, built } = counting(engine);
      const anew = checkedStatement(given(statement), engine, acme);
      assert.deepEqual(check(given(statement), acme), anew, `${engine}, first: ${what}`);
      assert.deepEqual(check(given(statement), acme), anew, `${engine}, kept: ${what}`);
      assert.equal(built(), 1, `${engine}: ${what}`);
    }
  }
});

test("other values fill the same text, and those of the one before are gone", () => {
  for (const engine of engines) {
    const { check, built } = counting(engine);
    const asked = (name: string, n: number) =>
      ticket(builders[engine])
        .where("name", "=", name)
        .where("n", "in", [n, n + 1])
        .where("at", "<", stored("datetime", `2026-01-0${n}T00:00:00.000Z`))
        .limit(n);
    const moment = (n: number) =>
      engine === "postgres" ? `2026-01-0${n}T00:00:00.000Z` : `2026-01-0${n} 00:00:00.000`;
    const first = check(asked("one", 1), acme);
    const second = check(asked("two", 5), acme);
    assert.deepEqual(first.parameters, [acme, "one", 1, 2, moment(1), 1]);
    assert.deepEqual(second.parameters, [acme, "two", 5, 6, moment(5), 5]);
    assert.equal(second.sql, first.sql);
    assert.equal(built(), 1);
  }
});

const ofTicket = (join: JoinBuilder<Record<string, Record<string, unknown>>, string>) =>
  join.onRef("team.workspace_id", "=", "ticket.workspace_id").onRef("team.id", "=", "ticket.team_id");

/** Two statements that differ in one thing alone. With this left out of the form, the second would get the text of the first. */
const parts: Readonly<Record<string, readonly ((build: Builder) => Statement)[]>> = {
  "the collection": ["ticket", "team"].map((table) => (build) => own(build, table).select("id")),
  "the name in the statement": ["a", "b"].map(
    (name) => (build) => build.selectFrom(`ticket as ${name}`).select("id").where("workspace_id", "=", acme),
  ),
  "a field that is given": ["name", "note"].map((field) => (build) => ticket(build).select(field)),
  "the field of a condition": ["name", "note"].map((field) => (build) => ticket(build).where(field, "=", "x")),
  "the comparison": (["=", "<>", "like"] as const).map((op) => (build) => ticket(build).where("name", op, "x")),
  "empty or not": [
    (build) => ticket(build).where("name", "is", null),
    (build) => ticket(build).where("name", "is not", null),
    (build) => ticket(build).where("name", "=", "x"),
  ],
  "the number of values": [[1], [1, 2], [1, 2, 3, 4]].map((list) => (build) => ticket(build).where("n", "in", list)),
  "a list and one value": [(build) => ticket(build).where("n", "in", [1]), (build) => ticket(build).where("n", "=", 1)],
  "a constant": [true, false].map((one) => (build) => ticket(build).where((e) => e.lit(one))),
  "and, or": [
    (build) => ticket(build).where((e) => e.parens(e.and([e("a", "=", 1), e("b", "=", 2)]))),
    (build) => ticket(build).where((e) => e.parens(e.or([e("a", "=", 1), e("b", "=", 2)]))),
  ],
  "not, exists": [
    (build) => ticket(build).where((e) => e.exists(own(build, "team").select("team.id"))),
    (build) => ticket(build).where((e) => e.not(e.exists(own(build, "team").select("team.id")))),
  ],
  "the field of the order": ["n", "m"].map((field) => (build) => ticket(build).orderBy(field)),
  "the number of fields in the order": [
    (build) => ticket(build).orderBy("n"),
    (build) => ticket(build).orderBy("n").orderBy("m"),
  ],
  "the direction": (["asc", "desc"] as const).map((way) => (build) => ticket(build).orderBy("n", way)),
  "a page": [
    (build) => ticket(build),
    (build) => ticket(build).limit(5),
    (build) => ticket(build).offset(5),
    (build) => ticket(build).limit(5).offset(5),
  ],
  "the kind of join": [
    (build) => own(build, "ticket").select("ticket.id").innerJoin("team", ofTicket),
    (build) => own(build, "ticket").select("ticket.id").leftJoin("team", ofTicket),
  ],
  "the relation of a join": ["team_id", "other_id"].map(
    (field) => (build) =>
      own(build, "ticket")
        .select("ticket.id")
        .innerJoin("team", (on) =>
          on.onRef("team.workspace_id", "=", "ticket.workspace_id").onRef("team.id", "=", `ticket.${field}`),
        ),
  ),
  "a function": (["min", "max"] as const).map(
    (name) => (build) => own(build, "ticket").select((e) => e.fn[name]("n").as("x")),
  ),
  "all or each once": [
    (build) => ticket(build).union(ticket(build)),
    (build) => ticket(build).unionAll(ticket(build)),
    (build) => ticket(build).distinct(),
  ],
  "a field that changes": ["name", "note"].map(
    (field) => (build) => build.updateTable("ticket").set(field, "x").where("workspace_id", "=", acme),
  ),
  "a field of a new row": ["name", "note"].map(
    (field) => (build) => build.insertInto("ticket").values({ workspace_id: acme, [field]: "x" }),
  ),
  "the number of new rows": [1, 2].map(
    (count) => (build) =>
      build.insertInto("ticket").values(Array.from({ length: count }, (_, n) => ({ workspace_id: acme, n }))),
  ),
  "the type around a value": ["1", "1.5", "1.55"].map(
    (amount) => (build) => ticket(build).where("n", "=", stored("decimal", amount)),
  ),
  "a value as it is, and one with a type": [
    (build) => ticket(build).where("n", "=", 1),
    (build) => ticket(build).where("n", "=", stored("bigint", "1")),
  ],
  "where one name ends": [(build) => ticket(build).select("a as bc"), (build) => ticket(build).select("ab as c")],
};
for (const [what, statements] of Object.entries(parts)) {
  test(`the form has ${what}`, () => {
    for (const engine of engines) {
      const { check } = counting(engine);
      const all = statements.map((statement) => given(statement(builders[engine])));
      for (const one of [...all, ...all]) {
        assert.deepEqual(check(one, acme), checkedStatement(one, engine, acme), engine);
      }
    }
  });
}

test("two trees never have one key, whatever stands in their names and texts", () => {
  const pairs = {
    "where a text ends": [
      ["a", 'b"c'],
      ['a"b', "c"],
    ],
    "where a list ends": [[["a"], "b"], [["a", "b"]]],
    "where a node ends": [{ a: { b: "x" }, c: "y" }, { a: { b: "x", c: "y" } }],
    "the name of a part": [{ a: "x" }, { b: "x" }],
  };
  for (const [what, [one, other]] of Object.entries(pairs)) {
    assert.notEqual(formOf(one, "postgres", acme)?.key, formOf(other, "postgres", acme)?.key, what);
  }
});

test("(S) what is known of a column is what reading it gives, so two that differ in one letter never get one text", () => {
  const keyOf = (selection: string | ReturnType<typeof columnAs>, isCompared: boolean) =>
    formOf(treeOf(builders.postgres.selectFrom("ticket as t").select(selection)), "postgres", acme, isCompared)?.key;
  const columns = [
    ["t.title", "value0"],
    ["t.title", "value1"],
    ["t.titl", "value0"],
    ["t.titl", "evalue0"],
    ["t.created_at", "value0"],
  ] as const;
  const keys = [false, true, false].map((isCompared) =>
    columns.map(([column, name]) => keyOf(columnAs(column, name), isCompared)),
  );
  const readAnew = columns.map(([column, name]) => keyOf(`${column} as ${name}`, false));
  assert.deepEqual(keys, [readAnew, readAnew, readAnew]);
  assert.equal(new Set(readAnew).size, columns.length);
});

test("a tree with something in it that nobody has thought of has no form", () => {
  for (const odd of [1, 1n, Symbol("a"), () => {}]) {
    assert.equal(formOf({ kind: "LimitNode", limit: odd }, "postgres", acme), undefined);
  }
});

test("an object in place of the workspace opens no way for another one", () => {
  const { check } = counting("postgres");
  const added = (workspace: unknown) =>
    from({
      ...treeOf(builders.postgres.insertInto("ticket").values({ workspace_id: acme })),
      values: { kind: "ValuesNode", values: [{ kind: "PrimitiveValueListNode", values: [workspace] }] },
    });
  assert.throws(() => check(added({ value: acme }), acme), TypeError);
  assert.throws(() => check(added(birch), acme), /needs session.workspaceId/);
});

test("the form has where empty values stand, which only PostgreSQL has to be told", () => {
  const { check } = counting("postgres");
  const first = ticket(builders.postgres).orderBy("n", (order) => order.asc().nullsFirst());
  const last = ticket(builders.postgres).orderBy("n", (order) => order.asc().nullsLast());
  assert.match(check(first, acme).sql, /nulls first$/);
  assert.match(check(last, acme).sql, /nulls last$/);
});

test("a statement without its workspace is refused each time, also when its sisters are kept", () => {
  for (const engine of engines) {
    const { check } = counting(engine);
    for (const statement of Object.values(tied(builders[engine]))) {
      check(given(statement), acme);
    }
    for (const [what, statement] of Object.entries(untied(builders[engine]))) {
      for (const time of ["first", "second"]) {
        assert.throws(() => check(given(statement), acme), TypeError, `${engine}, ${time}: ${what}`);
      }
    }
  }
});

test("a kept form is good for another workspace only with the ID of that one", () => {
  for (const engine of engines) {
    const { check, built } = counting(engine);
    const listOf = (workspace: string, author: string) =>
      builders[engine]
        .selectFrom("ticket")
        .select("id")
        .where("workspace_id", "=", workspace)
        .where("author", "=", author);
    assert.deepEqual(check(listOf(acme, "x"), acme).parameters, [acme, "x"]);
    assert.deepEqual(check(listOf(birch, "y"), birch).parameters, [birch, "y"]);
    assert.equal(built(), 1);
    assert.throws(() => check(listOf(acme, "x"), birch), /not tied/);
    assert.throws(() => check(listOf(birch, "x"), acme), /not tied/);
    // Each as an ordinary value beside the right tie.
    assert.deepEqual(check(listOf(acme, birch), acme).parameters, [acme, birch]);
    assert.deepEqual(check(listOf(acme, acme), acme).parameters, [acme, acme]);
    const added = (workspace: string) =>
      builders[engine].insertInto("ticket").values({ workspace_id: workspace, id: "1" });
    check(added(acme), acme);
    assert.throws(() => check(added(birch), acme), TypeError);
    assert.deepEqual(check(added(birch), birch).parameters, [birch, "1"]);
  }
});

test("a value that a server would change is refused also in a kept form, and the next one is good", () => {
  for (const engine of engines) {
    const { check, built } = counting(engine);
    const asked = (value: unknown) => ticket(builders[engine]).where("n", "=", value);
    for (const time of ["first", "kept"]) {
      for (const wrong of ["a\0", "\ud800", Number.NaN, undefined, 1n, {}, new Date(0)]) {
        assert.throws(() => check(asked(wrong), acme), TypeError, `${engine}, ${time}: ${typeof wrong}`);
      }
      assert.deepEqual(check(asked(-0), acme).parameters, [acme, 0]);
    }
    assert.equal(built(), 1);
  }
});

test("a form that was refused is not kept, and is tried anew", () => {
  const { check, built } = counting("postgres");
  const raw = ticket(builders.postgres).where(sql<boolean>`true`);
  assert.throws(() => check(raw, acme), /not allowed/);
  assert.throws(() => check(raw, acme), /not allowed/);
  assert.equal(built(), 2);
});

const numbered = (n: number) => ticket(builders.postgres).select(`f${n}`);

test("the last 1,000 forms are kept, and the one that was not used for the longest time goes first", () => {
  const { check, built } = counting("postgres");
  for (let n = 0; n < 1100; n += 1) {
    check(numbered(n), acme);
    assert.equal(check(numbered(0), acme).sql, checkedStatement(numbered(0), "postgres", acme).sql);
  }
  assert.equal(built(), 1100);
  check(numbered(1099), acme);
  check(numbered(102), acme);
  assert.equal(built(), 1100);
  assert.deepEqual(check(numbered(1), acme), checkedStatement(numbered(1), "postgres", acme));
  assert.equal(built(), 1101);
});

test("lists of all lengths up to 1,024 have 11 forms, and each keeps its values and repeats only the last", () => {
  for (const engine of engines) {
    for (const op of ["in", "not in"] as const) {
      const { check, built } = counting(engine);
      for (const length of [...Array.from({ length: 260 }, (_, n) => n + 1), 511, 512, 513, 1023, 1024]) {
        const values = Array.from({ length }, (_, n) => n);
        const { parameters } = check(ticket(builders[engine]).where("n", op, values), acme);
        assert.deepEqual(parameters.slice(0, length + 1), [acme, ...values]);
        assert.ok(parameters.slice(length + 1).every((value) => value === length - 1));
        assert.ok(parameters.length - 1 < 2 * length);
      }
      assert.equal(built(), 11, `${engine}: ${op}`);
    }
  }
});

test("a list of values with a type gets the same lengths", () => {
  for (const engine of engines) {
    const { check, built } = counting(engine);
    for (const amounts of [
      ["1", "2", "3"],
      ["4", "5", "6", "7"],
    ]) {
      const asked = ticket(builders[engine]).where(
        "n",
        "in",
        amounts.map((one) => stored("bigint", one)),
      );
      assert.deepEqual(check(asked, acme).parameters, [acme, ...amounts, ...(amounts.length === 3 ? ["3"] : [])]);
    }
    assert.equal(built(), 1);
  }
});

test("only lists of values behind `in` get other lengths", () => {
  for (const engine of engines) {
    const { check } = counting(engine);
    const build = builders[engine];
    const others = [
      build.insertInto("ticket").values([1, 2, 3].map((n) => ({ workspace_id: acme, a: n, b: n, c: n }))),
      ticket(build).where((e) => e("n", "in", [e.val(1), e.val(2), e.ref("m")])),
      ticket(build).select((e) => e.fn.coalesce("a", "b", e.val(3)).as("x")),
    ];
    for (const one of [...others, ...others]) {
      assert.deepEqual(check(one, acme), checkedStatement(one, engine, acme));
    }
  }
});

test("a list of 100 fields with 64 values in its condition is kept", () => {
  const { check, built } = counting("postgres");
  const wide = ticket(builders.postgres)
    .select(Array.from({ length: 100 }, (_, n) => `field_with_a_name_${n} as value${n}`))
    .where(
      "n",
      "in",
      Array.from({ length: 64 }, (_, n) => n),
    );
  check(wide, acme);
  assert.deepEqual(check(wide, acme), checkedStatement(wide, "postgres", acme));
  assert.equal(built(), 1);
});

test("a statement that is very long is right, and is not kept", () => {
  const { check, built } = counting("mariadb");
  const long = [
    ticket(builders.mariadb).where(
      "n",
      "in",
      Array.from({ length: 1025 }, (_, n) => n),
    ),
    ticket(builders.mariadb).select(Array.from({ length: 200 }, (_, n) => `field_with_a_long_name_${n}`)),
  ];
  for (const one of [...long, ...long]) {
    assert.deepEqual(check(one, acme), checkedStatement(one, "mariadb", acme));
  }
  assert.equal(built(), 4);
});

test("two databases share no form", () => {
  const [one, other] = [counting("postgres"), counting("postgres")];
  one.check(numbered(1), acme);
  other.check(numbered(1), acme);
  assert.deepEqual([one.built(), other.built()], [1, 1]);
});

test("without an answer to the contrary, a kept statement that is another one than the new one is refused", () => {
  const trees = [ticket(builders.postgres), ticket(builders.postgres), ticket(builders.postgres).limit(1)].map(treeOf);
  const changing = { toOperationNode: () => trees.shift() } as unknown as Given;
  assert.throws(() => checkFor("postgres")(changing, acme), /not the one that it stands for/);
});
