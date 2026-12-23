// The right to read the description of an app (RFC 22 rule 3, RFC 37 rule 28).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { accessOf, ana, ben, check, problemsOf } from "./support/desk.ts";

const right = "core.description.read";
const all = ({ record }: { record: { id: { isSet(): never } } }) => record.id.isSet();
const messages = (...grants: unknown[]) =>
  problemsOf(check({ "a.ts reader": defineRole("reader", { grants: grants as never }) })).map(
    ({ code, where, message }) => [code, where[0], message],
  );

test("RFC 37 rule 28: only a role that names the right may read the description", () => {
  const { ruleOf } = accessOf({
    reader: [allow(right)],
    // Every other right that this app has for reading and for an action without a record.
    other: [allow("ticket.read"), allow("core.member.read"), allow("report.send")],
  });
  const isAllowed = (...principals: Principal[]) => !ruleOf(principals, right).never;
  assert.equal(isAllowed(ana("reader")), true);
  assert.equal(isAllowed(ana("other", "reader")), true);
  for (const roles of [[], ["other"], ["nobody"]]) {
    assert.equal(isAllowed(ana(...roles)), false, roles.join());
  }
  // Everybody in the list has to have it, and nobody at all has it.
  assert.equal(isAllowed(ana("reader"), ben("other")), false);
  assert.equal(isAllowed(), false);
  // It gives nothing else.
  for (const other of ["ticket.read", "core.member.read", "report.send"]) {
    assert.equal(ruleOf([ana("reader")], other).never, true, other);
  }
});

test("RFC 22 rule 3: a name that is nearly the same is no right, and that to the state is none in such a role", () => {
  const wrong = [
    ...[
      "core.description.reed",
      "core.descriptions.read",
      "description.read",
      "core.description",
      "Core.description.read",
    ],
    ...["core.description.read ", "app.description.read", "core.state.read"],
  ];
  assert.deepEqual(
    messages(...wrong.map((name) => allow(name))),
    wrong.map((name, at) => [
      ...["access.invalid_rule", `access/a.ts: reader: grants[${at}].right`],
      `No collection and no action gives the right "${name}".`,
    ]),
  );
});

test("RFC 22 rule 3: a slip in the manifest of a plugin is told what is close to it", () => {
  const runsAs = { role: "csat.system", grants: ["core.description.reed"] };
  const [problem] = problemsOf(check({}, { plugins: [{ key: "csat", package: "@kite/a", runsAs, mayUse: [] }] }));
  assert.match(String(problem?.fix), /write "core\.description\.read" if you mean that, or another /);
});

test("RFC 22 rule 3: the right has no fields and no condition, and nothing can restrict it", () => {
  assert.deepEqual(messages(allow(right, { where: all, check: all, fields: ["title"] } as never)), [
    ["access.invalid_rule", "access/a.ts: reader: grants[0].where", `A grant for ${right} cannot have "where".`],
    ["access.invalid_rule", "access/a.ts: reader: grants[0].check", `A grant for ${right} cannot have "check".`],
    ["access.invalid_rule", "access/a.ts: reader: grants[0].fields", `A grant for ${right} cannot have "fields".`],
  ]);
  const restriction = defineRestriction(right, { must: () => assert.fail("nothing to look at"), message: "No" });
  assert.equal(
    problemsOf(check({ "a.ts closed": restriction }))[0]?.message,
    `${right} is about no record, so a restriction has nothing to look at.`,
  );
});

test("RFC 22 rule 19: a plugin gets the right only with a yes of the app, whatever the plugin is called", () => {
  for (const key of ["csat", "description"]) {
    const plugin = { key, package: "@kite/a", runsAs: { role: `${key}.system`, grants: [right] } };
    const [problem, ...more] = problemsOf(check({}, { plugins: [{ ...plugin, mayUse: ["ticket.read"] }] }));
    assert.deepEqual([problem?.code, more], ["access.needs_yes", []]);
    assert.equal(
      problem?.message,
      `This plugin asks for the right "${right}", which belongs to core. If the app allows it, this plugin, also in ` +
        "later versions, could read the description of the app.",
    );
    const allowed = check({}, { plugins: [{ ...plugin, mayUse: [right] }] });
    const asking: Principal = { kind: "system", roles: [`${key}.system`] };
    assert.equal(allowed.ok && allowed.access.ruleOf([asking], right).never, false);
  }
});

test("RFC 33 rule 14: test.all may read the description too", () => {
  const outcome = check({}, { testRole: true });
  assert.equal(outcome.ok && outcome.access.ruleOf([{ kind: "system", roles: ["test.all"] }], right).never, false);
});
