// The conditions of the roles, written as functions (RFC 22 rules 10, 11, 13 to 16 and 23).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allow,
  defineRestriction,
  defineRole,
  field,
  type RuleCondition,
  type RuleRecord,
  readRule,
  related,
} from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { ana, check, link, modelWith, problemsOf, ticketFields } from "./support/desk.ts";

type Given = { readonly record: RuleRecord; readonly principal: Record<string, unknown> };

/** Checks each as `where` of a grant for reading tickets, in one role. */
const checkAll = (...asked: unknown[]) =>
  check({
    "a.ts agent": defineRole("agent", { grants: asked.map((where) => allow("ticket.read", { where } as never)) }),
  });
/** Each problem of one function: its place below `where`, and its message. */
const mistakes = (asked: unknown) =>
  problemsOf(checkAll(asked)).map(({ code, where, message }) => {
    assert.equal(code, "access.invalid_rule");
    return [where[0]?.replace("access/a.ts: agent: grants[0].where", ""), message];
  });

const noArrow = "This is no arrow function with one expression, so a part of it could be left out without a word.";
const hasSign = (sign: string) =>
  `This function has ${sign} in its text, also if only in a comment. JavaScript drops one side of it without a word.`;
const noCondition = "A condition is expected here or in a part of it, and something else was given.";
const dropped = (name: string) => `This condition is made and then dropped: {"field":"${name}","op":"eq","value":"x"}`;
const is = (record: RuleRecord, name: string): RuleCondition => field(record, name).eq("x");
/** A helper that keeps one and drops the other, as `&&` would. */
const last = (...all: readonly RuleCondition[]) => all.at(-1);

test("RFC 22 rule 15: a function that could drop a part without a word is refused, and never called", () => {
  const never = (): never => assert.fail("it was called");
  const where = {
    method({ record }: Given) {
      return record.id.isSet() ?? never();
    },
  };
  const texts: [unknown, string][] = [
    [({ record }: Given) => never() && is(record, "title"), hasSign("&&")],
    [({ record }: Given) => never() || is(record, "title"), hasSign("||")],
    [({ record }: Given) => never() ?? is(record, "title"), hasSign("?")],
    [({ record }: Given) => (never() ? is(record, "title") : is(record, "team")), hasSign("?")],
    [
      function* () {
        yield never();
      },
      noArrow,
    ],
    [async ({ record }: Given) => never() + is(record, "title"), noArrow],
    [where.method, noArrow],
    [class {}, noArrow],
    [(({ record }: Given) => is(record, "title")).bind(null), noArrow],
    [new Proxy(({ record }: Given) => is(record, "title"), {}), noArrow],
    ["record.title", "This is no function."],
    [null, "This is no function."],
    [{ field: "title", op: "isEmpty" }, "This is no function."],
  ];
  for (const [asked, message] of texts) {
    assert.deepEqual(mistakes(asked), [["", message]]);
  }
});

test("RFC 22 rule 15: a block is refused, whatever stands before it", () => {
  const blocks = [
    "({ record }) => { return record.title.isSet(); }",
    "({ record }) => { if (record.title.isSet()) return record.team.isSet(); return record.lead.isSet(); }",
    "({ record }) => /* a */ { /* b */ return record.title.isSet(); }",
    "({ record }) => // a\n { return record.title.isSet(); }",
    "given => { return given.record.title.isSet(); }",
    "({ record } /* ) => a */) => { return record.title.isSet(); }",
    "({ record } = {}) => record.title.isSet()",
    "async given => given.record.title.isSet()",
    "function ({ record }) { return record.title.isSet(); }",
  ];
  const signs = [
    "({ record }) => record?.title.isSet()",
    "({ record }) => record.title.eq('who?')",
    "({ record }) => /* really? */ record.title.isSet()",
  ];
  const good = [
    "({ record }) => record.title.isSet()",
    "({ record: ticket, }) => ticket.title.isSet()",
    "given => given.record.title.isSet()",
    "async => async.record.title.isSet()",
    "(/* { */ { record }) /* a */ => // b {\n (record.title.isSet())",
  ];
  // As an app writes it, without what the compiler or the formatter of this repository makes of it.
  const asWritten = (text: string) => new Function(`return ${text};`)() as unknown;
  for (const text of blocks) {
    assert.deepEqual(mistakes(asWritten(text)), [["", noArrow]], text);
  }
  for (const text of signs) {
    assert.deepEqual(mistakes(asWritten(text)), [["", hasSign("?")]], text);
  }
  for (const text of good) {
    assert.deepEqual(mistakes(asWritten(text)), [], text);
  }
});

test("RFC 22 rule 15: what is not refused", () => {
  const both = (record: RuleRecord) => is(record, "title").and(is(record, "billingNotes"));
  const good = [
    ({ record }: Given): RuleCondition => is(record, "title"),
    ({ record, principal }: Given) => record.lead.eq(principal.member).or(record.csat_skip.isEmpty()),
    ({ record }: Given) => both(record),
    ({ record }: Given) => record.team.notIn([]),
    ({ record }: Given) => related(record, "task.ticket").some((task) => task.state.eq("open")),
  ];
  assert.deepEqual(problemsOf(checkAll(...good)), []);
});

test("RFC 22 rule 15: each condition is part of the result once, and is made in this function", () => {
  let outside: RuleCondition | undefined;
  readRule(({ record }) => {
    outside = is(record, "title");
    return outside;
  });
  const shared = outside as unknown as RuleCondition;
  const byHand = { and: [] } as never;
  const cases: [(given: Given) => unknown, string[]][] = [
    [({ record }) => last(is(record, "title"), is(record, "team")), [dropped("title")]],
    // JavaScript makes a number and a boolean of them.
    [
      ({ record }) => Number(is(record, "title")) | Number(is(record, "team")),
      [noCondition, dropped("title"), dropped("team")],
    ],
    [({ record }) => !is(record, "title"), [noCondition, dropped("title")]],
    [({ record }) => record.title === "x", [noCondition]],
    [({ record }) => record.title, [noCondition]],
    [() => shared, [noCondition]],
    [({ record }) => is(record, "title").or(shared), [noCondition]],
    [() => byHand, [noCondition]],
    [({ record }) => is(record, "title").or(byHand), [noCondition]],
    [
      ({ record }) => ((one) => one.or(one.not()))(is(record, "title")),
      ['This condition is used more than once: {"field":"title","op":"eq","value":"x"}'],
    ],
  ];
  for (const [asked, messages] of cases) {
    assert.deepEqual(
      mistakes(asked),
      messages.map((message) => ["", message]),
    );
  }
});

test("RFC 22 rule 10: each function is called once, and one that throws hides no other mistake", () => {
  let calls = 0;
  const count = (condition: RuleCondition) => {
    calls += 1;
    return condition;
  };
  const counted = ({ record }: Given) => count(is(record, "title"));
  const hostile = {
    get message(): string {
      throw new Error("no");
    },
  };
  const throwing = (error: unknown) => () =>
    ((): never => {
      throw error;
    })();
  const outcome = checkAll(
    counted,
    throwing(new Error("no team\u001b[2J")),
    throwing("a text"),
    throwing(Object.setPrototypeOf(hostile, Error.prototype)),
    ({ record }: Given) => is(record, "titel"),
  );
  assert.equal(calls, 1);
  const fix = "correct the function.";
  const error = (at: number, text: string) => ({
    ...{ code: "access.invalid_rule", message: `This function throws an error: ${text}`, fix },
    where: [`access/a.ts: agent: grants[${at}].where`],
  });
  assert.deepEqual(problemsOf(outcome).slice(0, 3), [
    error(1, '"no team\\u001b[2J"'),
    error(2, "a text"),
    error(3, "one that cannot be shown."),
  ]);
  assert.deepEqual(problemsOf(outcome)[3]?.where, ["access/a.ts: agent: grants[4].where.field"]);
  assert.equal(problemsOf(outcome).length, 4);
});

test("RFC 22 rules 13, 14 and 23: a mistake in a condition has its place in it", () => {
  const readable = "`isReadable()` stands only behind a relation.";
  const one = 'Expected: a param of the type "id" that is a list.';
  const cases: [(given: Given) => unknown, [string, string][]][] = [
    [
      ({ record, principal }) =>
        record.team.in(principal.teams).or(record.title.isReadable(), record.team.eq(principal.owner)),
      [
        [".or[0].value", "There is no principal.teams."],
        [".or[1]", readable],
        [".or[2].value", "There is no principal.owner."],
      ],
    ],
    [({ record }) => record.team.isReadable(), []],
    [({ record }) => record.id.isReadable(), [["", readable]]],
    [({ record }) => related(record, "task.ticket").none((task) => task.state.isReadable()), [[".none", readable]]],
    [({ record }) => record.team.isReadable(false), [["", "`isReadable` takes no value."]]],
    [
      ({ record, principal }) => record.team.in(principal["isReadable()"]),
      [[".value", "There is no principal.isReadable()."]],
    ],
    [({ record, principal }) => record.team.notIn(principal.member), [[".not.value", one]]],
    [({ record }) => record.team.notIn(), [[".not.value", "Expected: a list of values."]]],
    [({ record }) => record.team.in(), [[".value", "Expected: a list of values."]]],
  ];
  for (const [asked, expected] of cases) {
    assert.deepEqual(mistakes(asked), expected);
  }
  const [[place, message] = []] = mistakes(({ record }: Given) => record.taem.eq("x"));
  assert.equal(place, ".field");
  assert.match(String(message), /^"taem" cannot stand here\. Expected: one of these: .*title/);
  // Also where only the condition around it was written.
  const inside = mistakes(({ record }: Given) => record.taem.ne("x"));
  assert.deepEqual(inside, [[".not.field", message]]);
});

test("RFC 22 rule 16: 100 comparisons are allowed and 101 are not", () => {
  const many = (record: RuleRecord, count: number) =>
    is(record, "title").or(...Array.from({ length: count - 1 }, () => is(record, "title")));
  assert.deepEqual(
    mistakes(({ record }: Given) => many(record, 100)),
    [],
  );
  assert.equal(mistakes(({ record }: Given) => many(record, 101)).length, 1);
  // More mistakes than one condition reports: it says so.
  const wrong = mistakes(({ record }: Given) =>
    is(record, "title").or(...Array.from({ length: 21 }, (_, at) => is(record, `no${at}`))),
  );
  assert.deepEqual([wrong.length, wrong.at(-1)], [21, ["", "This condition has more mistakes than these."]]);
});

test("RFC 22 rules 6 and 10: a grant keeps its conditions, before and after", () => {
  const title = { owner: "app", id: "fld_title" };
  const byTitle = { field: title, op: "eq", value: "x", form: "text" };
  const empty = { field: title, op: "isEmpty", form: "text" };
  const all = { and: [] };
  const none = new Set<string>();
  const fields = new Set(["app.fld_title", "app.fld_billingNotes", "app.fld_team", "app.fld_lead"]);
  const where = ({ record }: Given) => is(record, "title");
  const after = ({ record }: Given) => record.title.isEmpty();
  const cases: [grant: [right: string, written?: never], part: unknown][] = [
    [["ticket.read", { where } as never], { before: byTitle, fields }],
    [["ticket.create", { where } as never], { before: byTitle, fields }],
    [["ticket.close", { where } as never], { before: byTitle, after: byTitle, fields: none }],
    [["ticket.close", { where, check: after } as never], { before: byTitle, after: empty, fields: none }],
    [["ticket.close", { check: after } as never], { before: all, after: empty, fields: none }],
    [["ticket.update"], { before: all, after: all, fields }],
    [["ticket.delete"], { before: all, fields: none }],
    [["report.send"], { before: all, fields: none }],
  ];
  for (const [grant, part] of cases) {
    const outcome = check({ "a.ts agent": defineRole("agent", { grants: [allow(...grant)] }) });
    assert.deepEqual(outcome.ok && outcome.access.ruleOf([ana("agent")], grant[0]).sides, [{ parts: [part] }]);
  }
});

test("(S) a path never goes over a relation to several records, where it would quietly mean one of them", () => {
  const model = modelWith([...ticketFields, { ...link("teams", "team"), many: true } as Field]);
  const cases: [(given: Given) => unknown, at: string, relation: string][] = [
    [({ record }) => record["task.ticket"].state.ne("open"), "", "task.ticket"],
    [
      ({ record }) => is(record, "title").and(record.team["ticket.team"].title.eq("x").not()),
      ".and[1].not.some",
      "ticket.team",
    ],
    [({ record }) => record.teams.name.ne("blue"), "", "teams"],
    [
      ({ record }) =>
        record.teams.every((one: RuleRecord) =>
          related(one, "ticket.team").none((ticket) => ticket.teams.name.eq("a")),
        ),
      ".every.none",
      "teams",
    ],
  ];
  for (const [asked, at, relation] of cases) {
    for (const [name, value, place] of [
      ["agent", defineRole("agent", { grants: [allow("ticket.read", { where: asked } as never)] }), "grants[0].where"],
      ["kept", defineRestriction("ticket.update", { must: asked, message: "No." } as never), "must"],
    ] as const) {
      const problems = problemsOf(check({ [`a.ts ${name}`]: value }, { model }));
      assert.deepEqual(
        problems.map(({ code, where, fix }) => [code, where, fix.includes(`related(record, "${relation}")`)]),
        [["access.invalid_rule", [`access/a.ts: ${name}: ${place}${at}`], true]],
        String(asked),
      );
    }
  }
});
