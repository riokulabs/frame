// The role `core.owner`, which every app has: it hands out access and opens nothing (RFC 38 rules 9 to 11, RFC 39 rule 30).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "@unpublished/access";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { coreMember } from "@unpublished/schema";
import { action, ana, catalog, check, modelWith, problemsOf, ticket } from "./support/desk.ts";

const ofCore = ["core.role.give", "core.role.take", "core.token.create", "core.token.stop"].map((name) => ({
  ...action(name, "code"),
  owner: "core",
}));
const replace = { ...action("core.token.replace", "code"), owner: "core", permissions: [] };
const more = { catalog: [...catalog, ...ofCore, replace] };
const ofOwner = [
  ...["core.member.read", "core.role.give", "core.role.take", "core.role.list"],
  ...["core.token.create", "core.token.list", "core.token.stop"],
];
const everyRight = [
  ...[...modelWith().collections, ...modelWith().core].map(({ name }) => `${name}.read`),
  ...more.catalog.map(({ name }) => name),
  ...["core.description.read", "core.role.list", "core.token.list"],
];
function accessWith(values: Readonly<Record<string, unknown>>) {
  const outcome = check(values, more);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}
const problemsWith = (grants: readonly unknown[]) =>
  problemsOf(check({ "a.ts lead": defineRole("lead", { grants: grants as never }) }, more)).map(({ code, where }) => [
    code,
    ...where,
  ]);
const all = ({ record }: { record: { id: { isSet(): never } } }) => record.id.isSet();

test("(S) RFC 38 rule 9: an owner has seven rights, and none to a record or an action of the app", () => {
  const { ruleOf } = accessWith({ "a.ts agent": defineRole("agent", { grants: [allow("ticket.read")] }) });
  const allowed = (...roles: string[]) => everyRight.filter((right) => !ruleOf([ana(...roles)], right).never);
  assert.deepEqual(allowed("core.owner").sort(), [...ofOwner].sort());
  // With another role they have both, and not more.
  assert.deepEqual(allowed("core.owner", "agent").sort(), [...ofOwner, "ticket.read"].sort());
  assert.deepEqual(allowed("agent"), ["ticket.read"]);
});

test("RFC 38 rule 10: a role of the app can have the rights of an owner", () => {
  const { ruleOf } = accessWith({
    "a.ts lead": defineRole("lead", { grants: ofOwner.map((right) => allow(right)) }),
    ...Object.fromEntries(
      ofOwner.map((right, index) => [`b.ts one${index}`, defineRole(`one${index}`, { grants: [allow(right)] })]),
    ),
  });
  const allowed = (role: string) => everyRight.filter((right) => !ruleOf([ana(role)], right).never).sort();
  assert.deepEqual(allowed("lead"), [...ofOwner].sort());
  for (const [index, right] of ofOwner.entries()) {
    assert.deepEqual(allowed(`one${index}`), [right]);
  }
});

test("(S) RFC 39 rule 29: there is no right to replace a token, so nobody can be promised one", () => {
  const right = "core.token.replace";
  assert.deepEqual(problemsWith([allow(right)]), [["access.invalid_rule", "access/a.ts: lead: grants[0].right"]]);
  const plugin = { key: "csat", package: "@kite/csat", runsAs: { role: "csat.system", grants: [right] } };
  const problems = problemsOf(check({}, { ...more, plugins: [{ ...plugin, mayUse: [right] }] }));
  assert.ok(problems.length > 0 && problems.every(({ code }) => code === "access.invalid_rule"));
  assert.equal(accessWith({}).ruleOf([ana("core.owner")], right).never, true);
});

test("(S) a role of the app that is called owner has what the app gives it, and none of the rights of the built-in one", () => {
  const { ruleOf, missingFor } = accessWith({ "a.ts owner": defineRole("owner", { grants: [allow("ticket.read")] }) });
  const allowed = everyRight.filter((right) => !ruleOf([ana("owner")], right).never);
  assert.deepEqual(allowed, ["ticket.read"]);
  const missing = missingFor(["owner"], "core.owner")?.map(({ right }) => right) ?? [];
  assert.deepEqual(
    ofOwner.filter((right) => !missing.includes(right)),
    [],
  );
});

test("(S) RFC 38 rule 9: a restriction of the app counts for an owner too", () => {
  const named = defineRestriction("core.member.read", {
    must: ({ record }) => (record as never as { name: { isSet(): never } }).name.isSet(),
    message: "Has no name",
  });
  const rule = accessWith({ "a.ts named": named }).ruleOf([ana("core.owner")], "core.member.read");
  const reads = (values: Parameters<typeof ticket>[0]) =>
    decide({ rule, reading: "new record", record: ticket(values), after: "no change", fields: [] }).ok;
  assert.deepEqual([reads({ name: "Tom" }), reads({})], [true, false]);
  assert.equal(coreMember.fields[0]?.id, "fld_name");
});

test("(S) RFC 38 rules 11 and 24: a grant for one of these rights has no condition and no fields, but one for reading members", () => {
  for (const right of ofOwner.slice(1)) {
    for (const [key, value] of [
      ["where", all],
      ["check", all],
      ["fields", ["name"]],
    ] as const) {
      assert.deepEqual(problemsWith([allow(right, { [key]: value } as never)]), [
        ["access.invalid_rule", `access/a.ts: lead: grants[0].${key}`],
      ]);
    }
  }
  assert.deepEqual(problemsWith([allow("core.member.read", { where: all } as never)]), []);
  for (const right of ["core.role.gvie", "core.role.lists", "core.roles.take", "role.give", "core.role"]) {
    assert.deepEqual(problemsWith([allow(right)]), [["access.invalid_rule", "access/a.ts: lead: grants[0].right"]]);
  }
});

test("(S) RFC 22 rules 2 and 21: no file makes a role owner, and no action runs as one", () => {
  const owner = defineRole("core.owner", { grants: [] });
  assert.deepEqual(
    problemsOf(check({ "a.ts owner": owner }, more)).map(({ code, where }) => [code, ...where]),
    [["access.invalid_rule", "access/a.ts: owner: name"]],
  );
  for (const by of ["app", "csat"]) {
    const asOwner = { ...action("report.all", "code"), owner: by, runsAs: "core.owner" };
    const plugins = [{ key: "csat", package: "@kite/csat", mayUse: [] }];
    const [problem, ...others] = problemsOf(check({}, { catalog: [...catalog, asOwner], plugins }));
    assert.deepEqual([problem?.code, others], ["access.invalid_rule", []]);
    assert.match(problem?.message ?? "", /There is no role "core.owner" for this action/);
  }
  const plugin = { key: "csat", package: "@kite/csat", runsAs: { role: "core.owner", grants: [] }, mayUse: [] };
  assert.deepEqual(
    problemsOf(check({}, { plugins: [plugin] })).map(({ code }) => code),
    ["access.invalid_rule"],
  );
});

test("(S) RFC 22 rule 19: a plugin gets a right of an owner only with a yes of the app", () => {
  for (const right of ofOwner) {
    const plugin = { key: "csat", package: "@kite/csat", runsAs: { role: "csat.system", grants: [right] } };
    const codes = (mayUse: readonly string[]) =>
      problemsOf(check({}, { ...more, plugins: [{ ...plugin, mayUse }] })).map(({ code }) => code);
    assert.deepEqual([codes([]), codes([right])], [["access.needs_yes"], []], right);
  }
});
