// Circles of `isReadable()`, and how much the rules for one right may add up to (RFC 22 rules 14 and 39).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AccessProblem, makeAccess } from "@unpublished/access";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { action, collection, link, modelWith, pointing, problemsOf, text } from "./support/desk.ts";
import type { Given } from "./support/world.ts";

/** Collections c0, c1 and so on. Each has a relation to the one after it and two others that a test needs. */
const modelOf = (count: number): Model => ({
  ...modelWith(),
  collections: Array.from({ length: count }, (_, at) => ({
    ...collection(`c${at}`, [
      ...[text("title"), link("next", `c${Math.min(at + 1, count - 1)}`)],
      ...[link("first", "c0"), link("last", `c${count - 1}`)],
    ]),
    pointedAtBy: at === 0 ? [] : [pointing(`c${at - 1}`, "next")],
  })),
});
type Asked = (given: Given) => unknown;
const grant = (at: number, where?: Asked, right = "read") =>
  allow(`c${at}.${right}`, { ...(where && { where }) } as never);
const role = (name: string, ...grants: ReturnType<typeof allow>[]) => ({
  [`a.ts ${name}`]: defineRole(name, { grants }),
});
const must = (at: number, asked: Asked) => ({
  [`b.ts must${at}`]: defineRestriction(`c${at}.read`, { must: asked as never, message: "no" }),
});
type Options = Parameters<typeof makeAccess>[0];
const problems = (
  values: Readonly<Record<string, unknown>>,
  count = 4,
  plugins: Options["plugins"] = [],
  holdsSecret: Options["holdsSecret"] = () => false,
): readonly AccessProblem[] =>
  problemsOf(
    makeAccess({
      ...{ model: modelOf(count), plugins, holdsSecret, shown: () => ({ and: [] }) },
      catalog: [action("c0.update", "collection", "c0")],
      own: Object.entries(values).map(([at, value]) => {
        const [file = "", name = ""] = at.split(" ");
        return { file: `access/${file}`, name, value };
      }),
    }),
  );
const next: Asked = ({ record }) => record.next.isReadable();
const first: Asked = ({ record }) => record.first.isReadable();

const circle = (names: string, ...where: string[]) => [
  {
    code: "access.invalid_rule",
    message: `These rules follow each other in a circle with \`isReadable()\`: ${names}.`,
    where: where.map((place) => `access/${place}`),
    fix: "write out the condition of one of them in place of its `isReadable()`.",
  },
];

test("RFC 22 rule 14: rules that follow each other in a circle, with each place", () => {
  assert.deepEqual(problems(role("a", grant(0, first))), circle("c0.read", "a.ts: a: grants[0].where"));
  assert.deepEqual(
    problems(role("a", grant(0, next), grant(1, first))),
    circle("c0.read, c1.read", "a.ts: a: grants[0].where", "a.ts: a: grants[1].where"),
  );
  // The three of a circle, and not the one that only leads there. The halves stand in roles that one member can have.
  assert.deepEqual(
    problems({
      ...role("a", grant(1, next), grant(3, first)),
      ...role(
        "b",
        grant(0, next),
        grant(2, ({ record }) => record.title.eq("a").and(record.first.isReadable().not())),
      ),
    }),
    circle(
      "c1.read, c0.read, c2.read",
      ...["a.ts: a: grants[0].where", "a.ts: b: grants[0].where", "a.ts: b: grants[1].where"],
    ),
  );
  assert.deepEqual(
    problems({ ...role("a", grant(0, next), grant(1)), ...must(1, first) }),
    circle("c0.read, c1.read", "a.ts: a: grants[0].where", "b.ts: must1: must"),
  );
  assert.deepEqual(
    problems(
      role(
        "a",
        grant(1, ({ record }) => related(record, "c0.next").some((one) => one.next.isReadable())),
      ),
    ),
    circle("c1.read", "a.ts: a: grants[0].where"),
  );
  // One of the two also leads out of it, to a collection that has nothing to do with it.
  assert.deepEqual(
    problems(
      role(
        "a",
        grant(0, next),
        grant(1, ({ record }) => record.first.isReadable().or(record.last.isReadable())),
        grant(3, list(1)),
      ),
    ),
    circle("c0.read, c1.read", "a.ts: a: grants[0].where", "a.ts: a: grants[1].where"),
  );
  // Two circles are two problems.
  assert.equal(
    problems(
      role(
        "a",
        grant(0, first),
        grant(3, ({ record }) => record.last.isReadable()),
      ),
    ).length,
    2,
  );
});

test("RFC 22 rule 14: two ways to one collection are no circle, nor is a change that asks for reading", () => {
  const both: Asked = ({ record }) => record.next.isReadable().or(record.last.isReadable());
  assert.deepEqual(
    problems(
      role(
        "a",
        grant(0, both),
        grant(1, ({ record }) => record.last.isReadable()),
        grant(3),
      ),
    ),
    [],
  );
  assert.deepEqual(problems(role("a", grant(0), grant(0, first, "update"))), []);
});

const texts = (count: number) => Array.from({ length: count }, () => "a");
const list =
  (count: number): Asked =>
  ({ record }) =>
    record.title.in(texts(count));
const tooMany = (right: string, what: string, ...where: string[]) => [
  {
    code: "access.invalid_rule",
    message: `All conditions for ${right} together, with each \`isReadable()\` written out, ${what}.`,
    where: where.map((place) => `access/${place}`),
    fix: "compare with a field or an attribute in place of a long list, or follow fewer relations.",
  },
];

test("RFC 22 rule 39: 500 values for one right are allowed and 501 are not, wherever they stand", () => {
  const values = "have 501 values, and 500 are allowed";
  const two = (...counts: [number, number]) => ({
    ...role("a", grant(0, list(counts[0]))),
    ...role("b", grant(0, list(counts[1]))),
  });
  assert.deepEqual(problems(role("a", grant(0, list(500)))), []);
  assert.deepEqual(problems(two(300, 200)), []);
  // No single place is too large, and nobody has both roles.
  assert.deepEqual(
    problems(two(300, 201)),
    tooMany("c0.read", values, "a.ts: a: grants[0].where", "a.ts: b: grants[0].where"),
  );
  // A grant without a condition brings nothing, so it is not named. The role of a plugin counts with the others.
  const where = { field: "title", op: "in", value: texts(201) };
  const runsAs = { role: "csat.system", grants: [{ right: "c0.read", where }] };
  const csat = { key: "csat", package: "@kite/csat", runsAs, mayUse: ["c0.read"] };
  assert.deepEqual(problems(role("a", grant(0), grant(0, list(300))), 4, [csat]), [
    {
      ...tooMany("c0.read", values)[0],
      where: ["access/a.ts: a: grants[1].where", "@kite/csat: plugin.manifest.json: runsAs.grants[0].where"],
    },
  ]);
  const restricted = (count: number) => ({ ...role("a", grant(0, list(400))), ...must(0, list(count)) });
  assert.deepEqual(problems(restricted(100)), []);
  assert.deepEqual(
    problems(restricted(101)),
    tooMany("c0.read", values, "a.ts: a: grants[0].where", "b.ts: must0: must"),
  );
  // What `isReadable` brings, also from a restriction. A single value counts, and `isEmpty` has none.
  const followed = (count: number) => ({
    ...role(
      "a",
      grant(0, ({ record }) => record.next.isReadable().and(record.title.eq("a"), record.title.isEmpty())),
      grant(1, list(count)),
    ),
    ...must(1, list(99)),
  });
  assert.deepEqual(problems(followed(400)), []);
  assert.deepEqual(problems(followed(401)), tooMany("c0.read", values, "a.ts: a: grants[0].where"));
  // Before and after a change belong to one right, and one that is written once counts once.
  const change = (check?: Asked) =>
    role("a", allow("c0.update", { where: list(300), ...(check && { check }) } as never), grant(0, list(300)));
  assert.deepEqual(problems(change()), []);
  assert.deepEqual(problems(change(list(200))), []);
  assert.deepEqual(
    problems(change(list(201))),
    tooMany("c0.update", values, "a.ts: a: grants[0].where", "a.ts: a: grants[0].check"),
  );
});

test("RFC 22 rule 39: 50 places that look at other records are allowed and 51 are not", () => {
  const values = (more: number) => ({
    // One for the attribute, and one for the relation in it: 2.
    ...role(
      "c",
      grant(2, ({ record, principal }) => record.next.in(principal.mine)),
      grant(3),
    ),
    "c.ts mine": defineAttribute("mine", {
      from: "c3",
      where: (({ record }: Given) => record.first.title.eq("a")) as never,
    }),
    // A relation, and twice the rule above with one for each `isReadable()`: 7.
    ...role(
      "b",
      grant(1, ({ record }) => record.next.isReadable().or(record.first.title.eq("a"), record.next.isReadable())),
    ),
    // The rule above: 8. And as many relations as are missing, at most 10 in one condition.
    ...role("a", grant(0, next)),
    ...must(0, relations(10)),
    ...role("d", ...[10, 10, 10, more].map((count) => grant(0, relations(count)))),
  });
  const relations =
    (count: number): Asked =>
    ({ record }) =>
      record.title.eq("a").or(...Array.from({ length: count }, () => record.last.title.isEmpty()));
  assert.deepEqual(problems(values(2)), []);
  const [problem, ...others] = problems(values(3));
  assert.match(
    String(problem?.message),
    /^All conditions for c0\.read .* look at other records in 51 places, and 50 are/,
  );
  assert.equal(others.length, 0);
});

test("RFC 22 rule 39: the attribute counts as a place also for the record itself", () => {
  const plain = defineAttribute("mine", { from: "c0", where: (({ record }: Given) => record.title.eq("a")) as never });
  const values = (count: number) => ({
    ...role(
      "a",
      grant(0, ({ record, principal }) =>
        record.title.eq("a").or(...Array.from({ length: count }, () => record.id.in(principal.mine))),
      ),
    ),
    "c.ts mine": plain,
  });
  assert.deepEqual(problems(values(50)), []);
  assert.equal(problems(values(51)).length, 1);
});

test("RFC 22 rule 39: a long row that doubles each time is refused before anybody writes it out", () => {
  const twice: Asked = ({ record }) => record.next.isReadable().or(record.next.isReadable().not());
  const grants = Array.from({ length: 25 }, (_, at) => (at === 24 ? grant(at) : grant(at, twice)));
  const start = performance.now();
  // 2, 6, 14 and 30 places are allowed. Whatever follows the first one that is too large is not named again.
  assert.deepEqual(
    problems(role("a", ...grants), 25),
    tooMany("c19.read", "look at other records in 62 places, and 50 are allowed", "a.ts: a: grants[19].where"),
  );
  // Written out, there are millions of places, which takes far longer. A busy computer refuses in less.
  assert.ok(performance.now() - start < 10_000);
});

test("S-057.4 what the rules add up to is a problem that shows no secret in the name of a right", () => {
  const holdsSecret = (text: string) => text.includes("c1");
  const cases = [
    [role("a", grant(0, next), grant(1, first)), ["a.ts: a: grants[0].where", "a.ts: a: grants[1].where"]],
    [role("a", grant(1, list(300)), grant(1, list(201))), ["a.ts: a: grants[0].where", "a.ts: a: grants[1].where"]],
  ] as const;
  for (const [values, where] of cases) {
    assert.deepEqual(
      problems(values, 4, [], holdsSecret).map((problem) => [problem.message, problem.where]),
      [["The text of the problem is left out, because it contains a secret.", where.map((at) => `access/${at}`)]],
    );
    assert.ok(problems(values)[0]?.message.includes("c1.read"));
  }
});
