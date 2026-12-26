// The roles of an app, and every mistake in them, in one run (RFC 22 rules 1 to 3, 6, 8, 9 and 23).
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole, except } from "@unpublished/contracts";
import { ana, check, collection, modelWith, problemsOf, ticketFields } from "./support/desk.ts";

const roleWith = (...grants: unknown[]) => defineRole("agent", { grants: grants as never });
const problem = (where: string | string[], message: string, fix: string) => ({
  ...{ code: "access.invalid_rule", message, where: [where].flat(), fix },
});
const allMessages = (...grants: unknown[]) =>
  problemsOf(check({ "a.ts agent": roleWith(...grants) })).map(({ where, message }) => [where[0], message]);

const nameFix = "start with a small letter. Then come small letters, digits and hyphens, 40 characters at most.";
const rightFix = 'write "<collection>.read" or the name of one action. There is no sign for "all".';
const ofTicket =
  'write one of these: "ticket.read", "ticket.create", "ticket.update", "ticket.delete", "ticket.restore", ' +
  '"ticket.close", "ticket.reply". There is no sign for "all".';
const keyFix = "give it a value or take it out. Two files that import each other can cause this.";
const isSet = ({ record }: { record: { id: { isSet(): never } } }) => record.id.isSet();

const none = { grants: [] };
const long = "a".repeat(41);
const wrong = {
  "a.ts agent": roleWith(
    allow("order.read"),
    allow("ticket.reopen"),
    allow("ticket.*"),
    allow("*"),
    allow("ticket.read", { fields: ["titel", "version", "note"] }),
    allow("ticket.read", { fields: except("billingNotse", "createdAt") }),
    allow("ticket.create", { fields: ["title", "version"] }),
    allow("ticket.update", { fields: ["id"] }),
    allow("ticket.read", { fields: "title" as never }),
    allow("ticket.read", { were: isSet } as never),
    allow("ticket.read", { where: undefined, fields: undefined } as never),
    allow("ticket.read", undefined as never),
    "ticket.read",
    allow("ticket.read", isSet as never),
    // Its condition is only inherited, so the grant would be one for every record.
    allow("ticket.read", Object.create({ where: isSet })),
    allow("ticket.read", Object.defineProperty({}, "where", { get: () => assert.fail("a getter was run") })),
    allow("ticket.read", { fields: { except: ["title"], only: ["team"] } } as never),
  ),
  "b.ts big": defineRole("Agent", none),
  "b.ts long": defineRole(long, none),
  "b.ts owner": defineRole("owner", none),
  "b.ts everybody": defineRole("public", none),
  "b.ts nameless": defineRole(undefined as never, none),
  "b.ts again": defineRole("agent", none),
  "b.ts empty": defineRole("empty", {} as never),
  "b.ts more": defineRole("more", { ...none, extends: "agent" } as never),
  "c.ts helper": () => true,
  "c.ts kind": { kind: "constructor" },
  "c.ts almost": { ...defineRole("almost", none), extra: 1 },
  "c.ts new\u001b[2J": defineRole("a b", none),
};

test("RFC 22 rules 1 to 3, 8, 9 and 23: every mistake of all files in one run, each with its place", () => {
  const grant = (at: string) => `access/a.ts: agent: grants[${at}`;
  const unknown = (right: string) => `No collection and no action gives the right "${right}".`;
  const field = 'correct the name. One that a plugin added begins with the key of the plugin, such as "csat_skip".';
  const only =
    "export only what `defineRole`, `defineRestriction` or `defineAttribute` gives. What several files share stands outside access/.";
  const expected = [
    problem(grant("0].right"), unknown("order.read"), rightFix),
    problem(grant("1].right"), unknown("ticket.reopen"), ofTicket),
    problem(grant("2].right"), unknown("ticket.*"), ofTicket),
    problem(grant("3].right"), unknown("*"), rightFix),
    problem(grant("4].fields[0]"), 'ticket has no field "titel".', field),
    problem(grant("4].fields[2]"), 'ticket has no field "note".', field),
    problem(grant("5].fields.except[0]"), 'ticket has no field "billingNotse".', field),
    problem(grant("5].fields.except[1]"), 'Every grant for reading shows "createdAt".', "take it out."),
    problem(grant("6].fields[1]"), 'Nobody can give or change "version".', "take it out."),
    problem(grant("7].fields[0]"), 'Nobody can give or change "id".', "take it out."),
    problem(grant("8].fields"), "This is no list of fields.", 'write a list of names, or `except("<name>")`.'),
    problem(grant("9].were"), '"were" means nothing here.', "write only where, check, fields, history."),
    problem(grant("10].where"), '"where" is there, but undefined.', keyFix),
    problem(grant("10].fields"), '"fields" is there, but undefined.', keyFix),
    problem(grant("11].written"), '"written" is there, but undefined.', keyFix),
    problem(grant("12]"), "This is no grant.", 'write `allow("<right>")`.'),
    problem(grant("13]"), "The rule of this grant is no plain object.", "write `{ where, check, fields }`."),
    problem(grant("14]"), "The rule of this grant is no plain object.", "write `{ where, check, fields }`."),
    problem(grant("15]"), "The rule of this grant is no plain object.", "write `{ where, check, fields }`."),
    problem(grant("16].fields"), "This is no list of fields.", 'write a list of names, or `except("<name>")`.'),
    problem("access/b.ts: big: name", '"Agent" cannot be the name of a role.', nameFix),
    problem("access/b.ts: long: name", `"${long}" cannot be the name of a role.`, nameFix),
    problem("access/b.ts: owner: name", 'The name "owner" is kept for later.', "take another name."),
    problem("access/b.ts: everybody: name", 'The name "public" is kept for later.', "take another name."),
    problem("access/b.ts: nameless: name", "a value of the type undefined cannot be the name of a role.", nameFix),
    problem("access/b.ts: empty: grants", "A role needs a list of grants.", 'write `{ grants: [allow("<right>")] }`.'),
    problem("access/b.ts: more: extends", '"extends" means nothing here.', "write only grants."),
    problem("access/c.ts: helper", "This export is no role, restriction or attribute.", only),
    problem("access/c.ts: kind", "This export is no role, restriction or attribute.", only),
    problem("access/c.ts: almost", "This export is no role, restriction or attribute.", only),
    problem('access/c.ts: "new\\u001b[2J": name', '"a b" cannot be the name of a role.', nameFix),
    problem(
      ["access/a.ts: agent: name", "access/b.ts: again: name"],
      '2 roles are called "agent".',
      "give each role a name of its own.",
    ),
  ];
  assert.deepEqual(problemsOf(check(wrong)), expected);
  assert.deepEqual(problemsOf(check(wrong)), expected);
});

test("RFC 22 rule 23: one grant with a mistake in each of its parts gives all of them", () => {
  const where = "a text" as never;
  const grant = (right: string) => allow(right, { where, check: where, fields: ["titel"] } as never);
  const noFunction = "This is no function.";
  assert.deepEqual(allMessages(grant("ticket.update"), grant("order.read")), [
    ["access/a.ts: agent: grants[0].where", noFunction],
    ["access/a.ts: agent: grants[0].check", noFunction],
    ["access/a.ts: agent: grants[0].fields[0]", 'ticket has no field "titel".'],
    // Nobody knows the fields of this one.
    ["access/a.ts: agent: grants[1].right", 'No collection and no action gives the right "order.read".'],
    ["access/a.ts: agent: grants[1].where", noFunction],
    ["access/a.ts: agent: grants[1].check", noFunction],
  ]);
});

test("RFC 22 rule 2: names that are right", () => {
  const names = ["constructor", "a", "a-1", "a".repeat(40)];
  const outcome = check(Object.fromEntries(names.map((name) => [`a.ts ${name}`, defineRole(name, { grants: [] })])));
  assert.deepEqual(outcome.ok && outcome.warnings, []);
});

test("RFC 22 rule 6: each cell of the table that is not allowed, and each other one", () => {
  const rows: [right: string, allowed: string[]][] = [
    ["ticket.read", ["where", "fields", "history"]],
    ["ticket.create", ["where", "fields"]],
    ["ticket.update", ["where", "check", "fields"]],
    ["ticket.delete", ["where"]],
    ["ticket.close", ["where", "check"]],
    ["ticket.restore", ["where", "check"]],
    ["ticket.reply", ["where", "check"]],
    ["report.send", []],
    // Its name says nothing: it is an action from code.
    ["report.create", ["where", "check"]],
  ];
  const values = { where: isSet, check: isSet, fields: ["title"], history: true };
  for (const [right, allowed] of rows) {
    const refused = Object.keys(values).filter((key) => !allowed.includes(key));
    assert.deepEqual(
      problemsOf(check({ "a.ts agent": roleWith(allow(right, values as never)) })),
      refused.map((key) =>
        problem(
          `access/a.ts: agent: grants[0].${key}`,
          `A grant for ${right} cannot have "${key}".`,
          allowed.length === 0 ? "take it out." : `write only ${allowed.join(", ")}.`,
        ),
      ),
    );
    const good = Object.fromEntries(Object.entries(values).filter(([key]) => allowed.includes(key)));
    assert.deepEqual(allMessages(allow(right, good as never)), []);
  }
});

/** The fields that a grant for this right covers. */
function covered(right: string, fields: unknown, model = modelWith()) {
  const rule = fields === undefined ? [] : [{ fields } as never];
  const outcome = check({ "a.ts agent": roleWith(allow(right, ...rule)) }, { model });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { sides } = outcome.access.ruleOf([ana("agent")], right);
  return [...(sides[0]?.parts[0]?.fields ?? [])].sort();
}

test("RFC 22 rule 8: which fields a grant covers, before and after the owner and a plugin add one", () => {
  const more = (owner: string) => {
    const [first] = ticketFields;
    assert.ok(first !== undefined);
    return modelWith([
      ...ticketFields,
      { ...first, owner, id: "fld_new", name: owner === "app" ? "new" : `${owner}_new` },
    ]);
  };
  const own = ["app.fld_billingNotes", "app.fld_lead", "app.fld_team", "app.fld_title"];
  const cases: [fields: unknown, now: string[], withOwners: string[]][] = [
    [
      ["title", "csat_skip", "id"],
      ["app.fld_title", "csat.fld_skip"],
      ["app.fld_title", "csat.fld_skip"],
    ],
    [undefined, own, ["app.fld_billingNotes", "app.fld_lead", "app.fld_new", "app.fld_team", "app.fld_title"]],
    [except("billingNotes"), own.slice(1), ["app.fld_lead", "app.fld_new", "app.fld_team", "app.fld_title"]],
    [
      except("csat_skip"),
      own,
      ["app.fld_billingNotes", "app.fld_lead", "app.fld_new", "app.fld_team", "app.fld_title"],
    ],
    [[], [], []],
  ];
  for (const [fields, now, withOwners] of cases) {
    assert.deepEqual(covered("ticket.read", fields), now);
    assert.deepEqual(covered("ticket.read", fields, more("app")), withOwners);
    assert.deepEqual(covered("ticket.read", fields, more("other")), now);
  }
  assert.deepEqual(covered("ticket.update", except("billingNotes")), own.slice(1));
  // The app has added a field to the collection of a plugin.
  assert.deepEqual(covered("csat.survey.read", undefined), ["csat.fld_answer"]);
  assert.deepEqual(covered("csat.survey.read", ["app_note"]), ["app.fld_note"]);
  assert.deepEqual(covered("core.member.read", undefined), ["core.fld_name"]);
});

test("RFC 22 rule 8: a collection that has the name of a right is found by its whole name", () => {
  const model = { ...modelWith(), collections: [collection("a.read", ticketFields.slice(0, 1))] };
  assert.deepEqual(covered("a.read.read", undefined, model), ["app.fld_title"]);
});

test("RFC 22 rule 3: one role that two files export is not taken for two", () => {
  const agent = defineRole("agent", none);
  assert.deepEqual(problemsOf(check({ "index.ts agent": agent, "roles.ts agent": agent })), [
    problem(
      ["access/index.ts: agent: name", "access/roles.ts: agent: name"],
      'The role "agent" is exported 2 times.',
      "export it once. A file in access/ needs no other one to pass it on.",
    ),
  ]);
});
