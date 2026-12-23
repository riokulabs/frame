// No problem shows a secret, also none of which only the beginning would be left (RFC 11 rule 44).
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineAttribute, defineRestriction, defineRole, type RuleRecord } from "@unpublished/contracts";
import { catalog, check, problemsOf } from "./support/desk.ts";

type Given = { readonly record: RuleRecord };
const secrets = {
  short: "hunter2",
  "of two lines": "first line\nsecond line",
  long: `key-${"0123456789".repeat(300)}`,
};
const fail = (text: string): never => {
  throw new Error(text);
};
/** Whoever looks into it finds another one. */
const endless = (): object => Object.defineProperty({}, "next", { enumerable: true, get: endless });
/** Whoever looks into it gets an error. */
const gone = () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};
const reading = (where: unknown) => defineRole("agent", { grants: [allow("ticket.read", { where: where as never })] });

/** Exports with a mistake, each with the secret in another place. */
const holding = (secret: string): Readonly<Record<string, unknown>> => ({
  "an error": reading(({ record }: Given) => record[fail(`no access with ${secret}`)]),
  "a condition that is dropped": reading(({ record }: Given) => [record.title.eq(secret), record.title.isSet()][1]),
  "a condition that is used twice": reading(({ record }: Given) =>
    ((one) => one.or(one))(record.title.eq(secret) as never as { or(other: unknown): unknown }),
  ),
  "no condition": reading(() => ({ [secret]: 1 })),
  "an unknown field in a condition": reading(({ record }: Given) => (record[secret] as typeof record.id).isSet()),
  "an unknown right": defineRole("agent", { grants: [allow(`${secret}.read`)] }),
  "an unknown field": defineRole("agent", { grants: [allow("ticket.read", { fields: [secret] })] }),
  "an unknown key": defineRole("agent", { grants: [], [secret]: 1 } as never),
  "a wrong name": defineRole(`A ${secret}`, { grants: [] }),
  "a wrong name of an attribute": defineAttribute(`A ${secret}`, { from: secret, where: () => fail(secret) }),
  "a restriction": defineRestriction(secret, { must: () => fail(secret), message: "x" }),
});

for (const [kind, secret] of Object.entries(secrets)) {
  test(`S-057.4 a secret, here a ${kind} one, is in no problem of a rule`, () => {
    const holdsSecret = (text: string) => text.includes(secret);
    const leftOut = {
      code: "access.invalid_rule",
      message: "The text of the problem is left out, because it contains a secret.",
      where: ["access/a.ts"],
      fix: "take the secret out of this file. Then the problem is shown.",
    };
    for (const [what, value] of Object.entries(holding(secret))) {
      const problems = problemsOf(check({ "a.ts one": value }, { holdsSecret }));
      assert.ok(!JSON.stringify(problems).includes(secret.slice(0, 5)), `${what}: ${JSON.stringify(problems)}`);
      assert.deepEqual(problems.at(-1), leftOut, what);
    }
    const own = [{ file: "access/a.ts", name: secret, value: 7 }];
    assert.deepEqual(problemsOf(check({}, { holdsSecret, own }))[0]?.where, ["access/a.ts"]);
  });
}

test("S-057.4 a secret is found behind a value that JSON cannot write, and in every other form that is shown", () => {
  const secret = "hunter2";
  const circle: Record<string, unknown> = {};
  circle.self = circle;
  const thrower = { toJSON: () => fail("no") };
  const roleWith = (first: unknown) =>
    defineRole("agent", { grants: [allow("ticket.read", { x: first } as never), allow(secret)] });
  const cases: Readonly<Record<string, unknown>> = {
    "after a bigint": roleWith(1n),
    "after a circle": roleWith(circle),
    "after a toJSON that throws": roleWith(thrower),
    "after a getter that throws": roleWith(Object.defineProperty({}, "x", { enumerable: true, get: () => fail("no") })),
    "after a proxy that is gone": roleWith(gone()),
    "a name after a bigint": { kind: "role", x: 1n, name: `A ${secret}`, written: { grants: [] } },
    "a symbol as a key": defineRole("agent", { grants: [], [Symbol(secret)]: 1 } as never),
    "a text in an object as a name": defineRole(new String(secret) as never, { grants: [] }),
    "a text in an object as a right": defineRole("agent", { grants: [allow(new String(secret) as never)] }),
    "what toJSON gives": defineRole({ toJSON: () => secret } as never, { grants: [] }),
    "what a getter gives": defineRole(
      Object.defineProperty({}, "x", { enumerable: true, get: () => secret }) as never,
      { grants: [] },
    ),
  };
  for (const [what, value] of Object.entries({ ...cases, "a getter without an end": endless() })) {
    const problems = problemsOf(check({ "a.ts one": value }, { holdsSecret: (text) => text.includes(secret) }));
    assert.deepEqual(
      problems.map(({ message, where }) => [message, where]),
      [["The text of the problem is left out, because it contains a secret.", ["access/a.ts"]]],
      what,
    );
  }
});

test("S-057.4 two roles with a secret as their name are a problem that does not show it", () => {
  const role = () => defineRole("hunter2", { grants: [] });
  const holdsSecret = (text: string) => text.includes("hunter2");
  assert.deepEqual(problemsOf(check({ "a.ts one": role(), "b.ts two": role() }, { holdsSecret })), [
    {
      code: "access.invalid_rule",
      message: "The text of the problem is left out, because it contains a secret.",
      where: ["access/a.ts: one: name", "access/b.ts: two: name"],
      fix: "give each role a name of its own.",
    },
  ]);
});

test("S-057.4 a secret in one export leaves the problems of the others as they are", () => {
  const values = { "a.ts one": 7, "a.ts two": reading(() => fail("hunter2")), "b.ts three": 7 };
  const problems = problemsOf(check(values, { holdsSecret: (text) => text.includes("hunter2") }));
  assert.deepEqual(
    problems.map(({ where }) => where),
    [["access/a.ts: one"], ["access/a.ts"], ["access/b.ts: three"]],
  );
});

test("S-057.4 a secret in the manifest of a plugin, or in the role of an action, is not shown", () => {
  for (const secret of Object.values(secrets)) {
    const holdsSecret = (text: string) => text.includes(secret);
    const leftOut = (code: string, where: string) => ({
      ...{ code, message: "The text of the problem is left out, because it contains a secret." },
      ...{ where: [where], fix: "take the secret out of this file. Then the problem is shown." },
    });
    const asking = (runsAs: unknown) => [{ key: "csat", package: "@kite/csat", runsAs, mayUse: [] }];
    const manifest = leftOut("access.invalid_rule", "@kite/csat: plugin.manifest.json");
    for (const runsAs of [
      { role: secret, grants: [] },
      { role: "csat.system", grants: [secret] },
      { role: "csat.system", grants: [], [secret]: 1 },
      { role: "csat.system", grants: [{ right: "csat.survey.read", where: { [secret]: 1 } }] },
    ]) {
      assert.deepEqual(problemsOf(check({}, { holdsSecret, plugins: asking(runsAs) })), [manifest]);
    }
    const [first] = catalog;
    assert.ok(first !== undefined);
    const action = (name: string, runsAs: string) => ({ ...first, name, runsAs });
    const problems = check({}, { holdsSecret, catalog: [action("ticket.sweep", secret), action(secret, "closer")] });
    const ofActions = leftOut("access.invalid_rule", "actions of app");
    assert.deepEqual(problemsOf(problems), [ofActions, ofActions]);
  }
  // A right that needs a yes: its own code stays.
  const plugins = [{ key: "csat", package: "@kite/csat", runsAs: { role: "csat.system", grants: ["ticket.read"] } }];
  assert.deepEqual(
    problemsOf(
      check(
        {},
        { holdsSecret: (text) => text === "ticket.read", plugins: plugins.map((one) => ({ ...one, mayUse: [] })) },
      ),
    ).map(({ code, message }) => [code, message]),
    [["access.needs_yes", "The text of the problem is left out, because it contains a secret."]],
  );
});

test("S-057.4 the rights that a problem suggests have no name with a secret", () => {
  const value = defineRole("agent", { grants: [allow("ticket.edit")] });
  const holdsSecret = (text: string) => text.includes("clos") || text.includes("re");
  assert.deepEqual(
    problemsOf(check({ "a.ts one": value }, { holdsSecret })).map(({ fix }) => fix),
    ['write one of these: "ticket.update", "ticket.delete". There is no sign for "all".'],
  );
});
