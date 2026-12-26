// The role that a plugin asks for, and the yes of the app (RFC 22 rules 17 to 21).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, makeAccess, type Principal, type Rule } from "@unpublished/access";
import { allow, type CatalogAction, defineRestriction, defineRole } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { ana, catalog, collection, ids, modelWith, problemsOf, text } from "./support/desk.ts";
import { type Given, readable, type World } from "./support/world.ts";

/** The app of the other tests, and a collection of a plugin whose key begins with that of another one. */
const model: Model = {
  ...modelWith(),
  collections: [...modelWith().collections, collection("csat-pro.plan", [text("name", "csat-pro")], "csat-pro")],
};
const [first] = catalog;
assert.ok(first !== undefined);
const actionOf = (owner: string, name: string, more: Partial<CatalogAction> = {}): CatalogAction => ({
  ...{ ...first, name, owner, source: "code", permissions: [name] },
  ...more,
});
const plugin = (key: string, grants: unknown, mayUse: readonly string[] = [], role = `${key}.system`) => ({
  ...{ key, package: `@kite/${key}`, runsAs: { role, grants }, mayUse },
});
type Options = Parameters<typeof makeAccess>[0];
const check = (plugins: Options["plugins"], own: Readonly<Record<string, unknown>> = {}, more: Partial<Options> = {}) =>
  makeAccess({
    ...{ model, catalog: [...catalog, actionOf("csat", "csat.survey.send")], plugins },
    ...{
      shown: () => ({ and: [] }),
      holdsSecret: () => false,
      own: Object.entries(own).map(([name, value]) => ({ file: "access/a.ts", name, value })),
    },
    ...more,
  });
function accessOf(...given: Parameters<typeof check>): Access {
  const outcome = check(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}
const system = (...roles: string[]): Principal => ({ kind: "system", roles });
const csat = system("csat.system");
const codes = (...given: Parameters<typeof check>) =>
  problemsOf(check(...given)).map(({ code, where }) => [code, where[0]?.replace(": plugin.manifest.json: runsAs", "")]);
const partsOf = ({ sides, must }: Rule) => ({ parts: sides.map(({ parts }) => parts), must: must.length });

test("RFC 22 rule 20: a plugin without `runsAs` may do nothing, not even with its own collections", () => {
  const { ruleOf } = accessOf([{ key: "csat", package: "@kite/csat", mayUse: ["ticket.read"] }]);
  for (const right of ["csat.survey.read", "ticket.read", "csat.survey.send"]) {
    assert.equal(ruleOf([csat], right).never, true);
    assert.equal(ruleOf([system("nobody.system")], right).never, true);
  }
});

test("RFC 22 rules 17 and 18: a grant in the manifest gives the rule of the same grant in `access/`", () => {
  const written = { field: "title", op: "eq", value: "a" };
  const titled = ({ record }: Given) => record.title.eq("a");
  const must = ({ record }: Given) => record.lead.isEmpty();
  const grants = [
    "csat.survey.read",
    { right: "ticket.read", where: { not: written }, fields: { except: ["billingNotes"] } },
    { right: "ticket.update", where: written, check: { field: "team", op: "isEmpty" }, fields: ["csat_skip"] },
    "csat.survey.send",
  ];
  const same = [
    allow("csat.survey.read"),
    allow("ticket.read", {
      where: ({ record }: Given) => record.title.eq("a").not(),
      fields: { except: ["billingNotes"] },
    } as never),
    allow("ticket.update", {
      ...{ where: titled, check: ({ record }: Given) => record.team.isEmpty(), fields: ["csat_skip"] },
    } as never),
    allow("csat.survey.send"),
  ];
  const { ruleOf } = accessOf([plugin("csat", grants, ["ticket.read", "ticket.update"])], {
    same: defineRole("same", { grants: same }),
    noLead: defineRestriction("ticket.read", { must: must as never, message: "no" }),
  });
  for (const right of ["csat.survey.read", "ticket.read", "ticket.update", "csat.survey.send"]) {
    const rule = ruleOf([csat], right);
    assert.equal(rule.never, false);
    assert.deepEqual(partsOf(rule), partsOf(ruleOf([system("same")], right)));
    assert.equal(rule.must.length, right === "ticket.read" ? 1 : 0);
  }
  assert.equal(ruleOf([csat], "ticket.delete").never, true);
});

test("RFC 22 rules 17, 18 and 23: every mistake in a manifest in one run, each with its place", () => {
  const attribute = { field: "team", op: "in", value: { attribute: "teams" } };
  const grants = [
    "order.read",
    { right: "tickets.read" },
    { right: "csat.survey.read", where: { field: "nothing", op: "isEmpty" } },
    { right: "csat.survey.read", fields: ["nothing"], also: 1 },
    { right: "csat.survey.read", check: { and: [] } },
    { right: "csat.survey.read", fields: { except: "answer" } },
    { right: "csat.survey.read", fields: { except: ["answer"], only: [] } },
    { right: "ticket.read", where: attribute },
    { right: "ticket.read", where: { field: "team", op: "isReadable" } },
    { right: "ticket.read", where: null },
    { where: attribute },
    7,
  ];
  const place = (at: string) => ["access.invalid_rule", `@kite/csat.grants[${at}`];
  assert.deepEqual(codes([plugin("csat", grants, ["ticket.read"])]), [
    place("0]"),
    place("1].right"),
    place("2].where.field"),
    place("3].also"),
    place("3].fields[0]"),
    place("4].check"),
    place("5].fields"),
    place("6].fields"),
    place("7].where.value"),
    place("8].where"),
    place("9].where"),
    place("10]"),
    place("11]"),
  ]);
  for (const role of [undefined, "csat", "csat.other", "mail.system", "constructor"]) {
    assert.deepEqual(problemsOf(check([{ ...plugin("csat", []), runsAs: { role, grants: [] } }])).slice(-1), [
      {
        ...{ code: "access.invalid_rule", message: 'The role of this plugin has to be called "csat.system".' },
        ...{
          where: ["@kite/csat: plugin.manifest.json: runsAs.role"],
          fix: 'if the plugin is yours, write "csat.system". Otherwise tell its author.',
        },
      },
    ]);
  }
  for (const runsAs of [{ role: "csat.system" }, { role: "csat.system", grants: "ticket.read" }]) {
    assert.deepEqual(codes([{ ...plugin("csat", []), runsAs }]), [["access.invalid_rule", "@kite/csat.grants"]]);
  }
  const more = { role: "csat.system", grants: [], roles: [] };
  assert.deepEqual(codes([{ ...plugin("csat", []), runsAs: more }]), [["access.invalid_rule", "@kite/csat.roles"]]);
  for (const runsAs of [null, "csat.system", []]) {
    assert.deepEqual(codes([{ ...plugin("csat", []), runsAs }]), [["access.invalid_rule", "@kite/csat"]]);
  }
});

test("RFC 22 rule 19: for what belongs to others the app has to say yes, for each right", () => {
  const rights = ["ticket.read", "ticket.update", "report.send", "csat-pro.plan.read", "core.member.read"];
  const own = ["csat.survey.read", "csat.survey.send"];
  const needed = (...all: number[]) => all.map((at) => ["access.needs_yes", `@kite/csat.grants[${at}]`]);
  assert.deepEqual(codes([plugin("csat", [...rights, ...own])]), needed(0, 1, 2, 3, 4));
  assert.deepEqual(codes([plugin("csat", [...rights, ...own], rights)]), []);
  assert.deepEqual(codes([plugin("csat", [...rights, "nothing"], rights.slice(1))]), [
    ...needed(0),
    ["access.invalid_rule", "@kite/csat.grants[5]"],
  ]);
  // Its own field in a collection of the app, too.
  assert.deepEqual(codes([plugin("csat", [{ right: "ticket.read", fields: ["csat_skip"] }])]), needed(0));
  assert.deepEqual(problemsOf(check([plugin("csat", ["ticket.read"])])), [
    {
      code: "access.needs_yes",
      message:
        'This plugin asks for the right "ticket.read", which belongs to the app. If the app allows it, this plugin, ' +
        "also in later versions, could read every field of all records of ticket.",
      where: ["@kite/csat: plugin.manifest.json: runsAs.grants[0]"],
      fix: 'add it under "mayUse" for "@kite/csat" in app.config.json, or take the plugin out.',
    },
  ]);
});

test("RFC 22 rule 19: whose a right is stands in the model and the catalog, and not in its name", () => {
  const asks = (key: string, ...rights: string[]) => codes([plugin(key, rights)]).map(([code]) => code);
  assert.deepEqual(asks("ticket", "ticket.read", "ticket.update", "ticket.reply"), Array(3).fill("access.needs_yes"));
  assert.deepEqual(asks("report", "report.send"), ["access.needs_yes"]);
  assert.deepEqual(asks("csat", "csat-pro.plan.read"), ["access.needs_yes"]);
  assert.deepEqual(asks("csat-pro", "csat-pro.plan.read"), []);
  // An action of its own on a collection of the app shows records of the app.
  const its = { catalog: catalog.map((one) => (one.name === "ticket.reply" ? { ...one, owner: "csat" } : one)) };
  assert.deepEqual(codes([plugin("csat", ["ticket.reply"])], {}, its), [["access.needs_yes", "@kite/csat.grants[0]"]]);
  // And one of the app stays that of the app, whatever record it is for.
  const target: CatalogAction["input"] = {
    id: { type: "id", settings: { collection: "csat.survey" }, required: true, nullable: false, notEmpty: false },
  };
  const asked = { catalog: [actionOf("app", "report.ask", { target: "id", input: target })] };
  assert.deepEqual(codes([plugin("csat", ["report.ask"])], {}, asked), [["access.needs_yes", "@kite/csat.grants[0]"]]);
  assert.deepEqual(asks("csat-pro", "csat.survey.read"), ["access.needs_yes"]);
});

test("RFC 22 rule 19: a yes is the exact text of the right, for one package, and gives nothing by itself", () => {
  const near = ["ticket", "ticket.*", "*", "Ticket.read", "ticket.read ", "ticket.update", "ticket"];
  assert.deepEqual(codes([plugin("csat", ["ticket.read"], near)]), [["access.needs_yes", "@kite/csat.grants[0]"]]);
  assert.deepEqual(codes([plugin("mail", ["ticket.read"], ["ticket.read"]), plugin("csat", ["ticket.read"])]), [
    ["access.needs_yes", "@kite/csat.grants[0]"],
  ]);
  const { ruleOf } = accessOf([plugin("csat", ["csat.survey.read"], ["ticket.read"])]);
  assert.equal(ruleOf([csat], "ticket.read").never, true);
  // A later version may ask for more of the same right.
  assert.deepEqual(codes([plugin("csat", [{ right: "ticket.read", fields: ["title", "team"] }], ["ticket.read"])]), []);
});

test("RFC 22 rules 17 and 27: only a system role can have the role of a plugin", () => {
  const { ruleOf } = accessOf([plugin("csat", ["ticket.read", "csat.survey.read"], ["ticket.read"])], {
    all: defineRole("all", { grants: [allow("ticket.read"), allow("csat.survey.read")] }),
  });
  const role = "csat.system";
  const chain = (own: string, its: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: ids.ana, roles: [own] } },
  });
  const others: Principal[] = [ana(role), { kind: "service", roles: [role] }, chain(role, "all"), chain("all", role)];
  for (const right of ["ticket.read", "csat.survey.read"]) {
    for (const principal of others) {
      assert.equal(ruleOf([principal], right).never, true, JSON.stringify(principal));
    }
    assert.equal(ruleOf([csat], right).never, false);
    assert.equal(ruleOf([system("all")], right).never, false);
    assert.equal(ruleOf([csat, ana(role)], right).never, true);
  }
});

test("RFC 22 rules 18 and 28: a plugin is no member, also in a list with one", () => {
  const mine = { field: "lead", op: "eq", value: { param: "member" } };
  const world: World = {
    ticket: [
      { id: "1", title: "of Ana", lead: ids.ana },
      { id: "2", title: "of Ben", lead: ids.ben },
    ],
  };
  for (const where of [mine, { not: mine }]) {
    const access = accessOf([plugin("csat", [{ right: "ticket.read", where }], ["ticket.read"])], {
      all: defineRole("all", { grants: [allow("ticket.read")] }),
    });
    for (const list of [[csat], [csat, ana("all")], [ana("all"), csat]]) {
      assert.deepEqual(readable(access, list, world), []);
    }
    assert.deepEqual(readable(access, [ana("all")], world), ["of Ana", "of Ben"]);
  }
});

test("RFC 22 rule 21: an action runs as a role of its own author, and only as one that is there", () => {
  const role = defineRole("closer", { grants: [] });
  const run = (owner: string, runsAs: string, plugins: Options["plugins"] = []) => {
    const name = owner === "app" ? "ticket.sweep" : `${owner}.survey.sweep`;
    return problemsOf(check(plugins, { closer: role }, { catalog: [...catalog, actionOf(owner, name, { runsAs })] }));
  };
  const asks = [plugin("csat", []), plugin("mail", [])];
  assert.deepEqual(run("app", "closer"), []);
  assert.deepEqual(run("csat", "csat.system", asks), []);
  const refused = (name: string, runsAs: string, fix: string) => ({
    ...{ code: "access.invalid_rule", message: `There is no role "${runsAs}" for this action.` },
    ...{ where: [`${name}: runsAs`], fix },
  });
  const ofApp = "write the name of a role in access/.";
  const ofPlugin = 'if the plugin is yours, write "csat.system". Otherwise tell its author.';
  assert.deepEqual(run("app", "closed"), [refused("ticket.sweep", "closed", ofApp)]);
  assert.deepEqual(run("app", "csat.system", asks), [refused("ticket.sweep", "csat.system", ofApp)]);
  assert.equal(run("csat", "csat.system").length, 1);
  for (const other of ["csat.other", "mail.system", "closer"]) {
    assert.deepEqual(run("csat", other, asks), [refused("csat (@kite/csat): csat.survey.sweep", other, ofPlugin)]);
  }
});

test("RFC 22 rule 18: a mistake in a condition of a manifest is named with what stands there", () => {
  const grant = { right: "csat.survey.read", where: { field: "anser", op: "eq", value: "x" } };
  const [problem] = problemsOf(check([plugin("csat", [grant])]));
  assert.deepEqual(problem?.where, ["@kite/csat: plugin.manifest.json: runsAs.grants[0].where.field"]);
  assert.match(problem?.message ?? "", /^"anser" cannot stand here\. Expected: one of these: "answer", /);
});

test("RFC 22 rule 18: a grant of a plugin with a right that is close to none names those of the same collection", () => {
  const [problem] = problemsOf(check([plugin("csat", [{ right: "csat.survey.incinerate" }])]));
  assert.match(problem?.fix ?? "", /write one of these: "csat\.survey\.read", "csat\.survey\./);
});

test("(S) RFC 22 rule 51: a manifest cannot open the past, whatever it writes", () => {
  for (const history of [true, false, "yes"]) {
    const grants = [{ right: "csat.survey.read", history }];
    assert.deepEqual(codes([plugin("csat", grants)]), [["access.invalid_rule", "@kite/csat.grants[0].history"]]);
  }
});
