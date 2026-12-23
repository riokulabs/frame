// The two warnings of a check: a child that shows more than its parent, and a role that cannot create (RFC 22 rules 24
// to 26).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AccessProblem, makeAccess } from "@unpublished/access";
import { allow, defineRestriction, defineRole, related } from "@unpublished/contracts";
import type { Field, Model } from "@unpublished/schema";
import { action, added, ana, collection, link, modelWith, pointing, text } from "./support/desk.ts";
import type { Given } from "./support/world.ts";

const required = (field: Field): Field => ({ ...field, required: true }) as Field;
const state: Field = {
  ...{ owner: "app", id: "fld_status", name: "status", type: "state", initial: { owner: "app", id: "sta_new" } },
  ...{ states: [{ id: "sta_new", name: "new", category: "new", effects: [] }], transitions: [] },
};
const number: Field = { owner: "app", id: "fld_number", name: "number", type: "number", unique: true };
const model: Model = {
  ...modelWith(),
  collections: [
    {
      ...collection("message", [text("title"), required(link("ticket", "ticket")), link("copy", "ticket")]),
      pointedAtBy: [pointing("note", "message")],
    },
    {
      ...collection("ticket", [
        ...[
          required(text("title")),
          required(added(text("skip", "csat"))),
          { ...required(text("kind")), default: "a" } as Field,
        ],
        ...[text("notes"), link("customer", "customer"), state, number],
      ]),
      pointedAtBy: [pointing("message", "ticket"), pointing("message", "copy"), pointing("note", "ticket")],
    },
    collection("customer", [text("title")]),
    collection("note", [required(link("message", "message")), required(link("ticket", "ticket"))]),
    collection("csat.survey", [required(link("ticket", "ticket", "csat"))], "csat"),
  ],
};
type Asked = (given: Given) => unknown;
const reads = (name: string, where?: Asked) => allow(`${name}.read`, { ...(where && { where }) } as never);
const role = (name: string, ...grants: ReturnType<typeof allow>[]) => ({
  [`a.ts ${name}`]: defineRole(name, { grants }),
});
const restricted = (right: string) => ({
  [`b.ts ${right}`]: defineRestriction(right, {
    must: (({ record }: Given) => record.title.eq("secret value")) as never,
    message: "no",
  }),
});
const check = (values: Readonly<Record<string, unknown>>, more: Partial<Parameters<typeof makeAccess>[0]> = {}) =>
  makeAccess({
    ...{ model, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    catalog: [action("ticket.create", "collection"), action("ticket.update", "collection", "ticket")],
    own: Object.entries(values).map(([at, value]) => {
      const [file = "", name = ""] = at.split(" ");
      return { file: `access/${file}`, name, value };
    }),
    ...more,
  });
function warnings(...given: Parameters<typeof check>): readonly AccessProblem[] {
  const outcome = check(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.warnings;
}
/** The role, the collection, the relation and the grants of each. */
const shortly = (all: readonly AccessProblem[]) =>
  all.map(({ message, where }) => {
    const [, name, child, relation] = /^"(.*)" can read a (\S+) whose (\S+) it/.exec(message) ?? [];
    return `${name} ${child} ${relation} ${where.map((one) => one.replace(/^.*grants/u, "")).join("")}`;
  });

const titled: Asked = ({ record }) => record.title.eq("secret value");
const follows: Asked = ({ record }) => record.ticket.isReadable();

test("RFC 22 rules 24 and 26: the warning about a message whose ticket may not be read, whole", () => {
  const wide = [
    {
      code: "access.wide_child",
      message: '"agent" can read a message whose ticket it may not read: a record of ticket.',
      where: ["access/a.ts: agent: grants[1]"],
      fix: "add `record.ticket.isReadable()` to the condition, with `and` if there is one already.",
    },
  ];
  assert.deepEqual(warnings(role("agent", reads("ticket", titled), reads("message"))), wide);
  const copied = role(
    "agent",
    reads("ticket"),
    reads("message", ({ record }) => record.ticket.title.eq("secret value")),
  );
  assert.deepEqual(warnings(copied), []);
  assert.deepEqual(warnings({ ...copied, ...restricted("ticket.read") }), wide);
});

test("RFC 22 rule 24: when the warning comes, and when `isReadable` is enough", () => {
  const under = (...asked: Asked[]) =>
    shortly(warnings(role("a", reads("ticket", titled), ...asked.map((one) => reads("message", one)))));
  const wide: Asked[] = [
    ({ record }) => record.title.eq("a").or(record.ticket.isReadable()),
    ({ record }) => record.ticket.isReadable().not(),
    ({ record }) => record.ticket.isReadable().not().not(),
    ({ record }) => record.copy.isReadable(),
    ({ record }) => record.ticket.isEmpty(),
    ({ record }) => record.ticket.customer.isReadable(),
    ({ record }) => related(record, "note.message").some((note) => note.ticket.isReadable()),
  ];
  for (const asked of wide) {
    assert.deepEqual(under(asked), ["a message ticket [1]"], String(asked));
  }
  assert.deepEqual(under(follows), []);
  assert.deepEqual(
    under(({ record }) => record.title.eq("a").and(record.title.isSet().and(record.ticket.isReadable()))),
    [],
  );
  // Each grant for itself, and only those that have it not.
  assert.deepEqual(under(follows, titled, follows, titled), ["a message ticket [2][4]"]);
});

test("RFC 22 rule 24: it depends on what the same role may read of the parent", () => {
  assert.deepEqual(shortly(warnings(role("a", reads("message")))), ["a message ticket [0]"]);
  assert.deepEqual(warnings(role("a", reads("ticket", titled), reads("ticket"), reads("message"))), []);
  assert.deepEqual(warnings({ ...role("a", reads("ticket"), reads("message")), ...restricted("ticket.update") }), []);
  // Somebody can have one role without the other.
  assert.deepEqual(shortly(warnings({ ...role("a", reads("ticket")), ...role("b", reads("message")) })), [
    "b message ticket [0]",
  ]);
});

test("RFC 22 rule 24: a required relation to a member gives no warning, whatever the role may read", () => {
  const task = collection("task", [required(link("lead", "member")), required(link("ticket", "ticket"))]);
  const withTask = { model: { ...model, collections: [...model.collections, task] } };
  assert.deepEqual(shortly(warnings(role("a", reads("task")), withTask)), ["a task ticket [0]"]);
});

test("RFC 22 rule 24: once for each role, collection and relation, always in the same order", () => {
  const all = [
    reads("note"),
    reads("message"),
    reads("message", titled),
    reads("note", ({ record }) => record.message.isSet()),
  ];
  assert.deepEqual(shortly(warnings({ ...role("b", ...all), ...role("a", reads("note")) })), [
    "b message ticket [1][2]",
    ...["b note ticket [0][3]", "a note message [0]", "a note ticket [0]"],
  ]);
});

test("RFC 22 rules 17 and 24: the role of a plugin is a role too", () => {
  const runsAs = { role: "csat.system", grants: ["csat.survey.read"] };
  assert.deepEqual(warnings({}, { plugins: [{ key: "csat", package: "@kite/csat", runsAs, mayUse: [] }] }), [
    {
      code: "access.wide_child",
      message: '"csat.system" can read a csat.survey whose ticket it may not read: a record of ticket.',
      where: ["@kite/csat: plugin.manifest.json: runsAs.grants[0]"],
      fix: "check that the plugin needs this. A manifest cannot ask whether the ticket is readable.",
    },
  ]);
});

test("RFC 22 rules 8, 25 and 26: the warning about a role that cannot create what it may, whole", () => {
  const creates = (...lists: (readonly string[] | undefined)[]) =>
    warnings(role("agent", ...lists.map((fields) => allow("ticket.create", { ...(fields && { fields }) } as never))));
  const missing = (names: string, count = 1) => [
    {
      code: "access.cannot_create",
      message: `"agent" may create a ticket, but may not give what each one needs: ${names}.`,
      where: Array.from({ length: count }, (_, at) => `access/a.ts: agent: grants[${at}]`),
      fix: "name each of them in `fields` of one grant, or give it a default in the schema.",
    },
  ];
  assert.deepEqual(creates(["notes"]), missing("title, csat_skip"));
  // A grant without `fields` never covers the field of a plugin.
  assert.deepEqual(creates(undefined), missing("csat_skip"));
  assert.deepEqual(creates(["notes"], ["title"]), missing("csat_skip", 2));
  assert.deepEqual(creates(undefined, ["csat_skip"]), []);
  assert.deepEqual(warnings(role("agent", allow("ticket.update", { fields: ["notes"] } as never))), []);
});

test("RFC 22 rule 26: a warning stops nothing, and is not given beside a mistake", () => {
  const values = role("a", reads("ticket", titled), reads("message"));
  const outcome = check(values);
  assert.ok(outcome.ok && outcome.warnings.length === 1);
  assert.equal(outcome.access.ruleOf([ana("a")], "message.read").never, false);
  assert.doesNotMatch(JSON.stringify(outcome.warnings), /secret value/);
  const wrong = check({ ...values, ...role("b", reads("nothing")) });
  assert.ok(!wrong.ok);
  assert.deepEqual(
    wrong.problems.map(({ code }) => code),
    ["access.invalid_rule"],
  );
});

test("S-057.4 a warning shows no secret, wherever it stands: a role, a collection, a relation or a field", () => {
  const values = {
    "a.ts one": defineRole("reader", { grants: [reads("message")] }),
    "a.ts two": defineRole("maker", { grants: [allow("ticket.create", { fields: ["notes"] } as never)] }),
  };
  const [wide, create] = warnings(values);
  const hidden = {
    message: "The text of the problem is left out, because it contains a secret.",
    fix: "take the secret out of this file. Then the problem is shown.",
  };
  const hiding = (secret: string) => warnings(values, { holdsSecret: (given) => given.includes(secret) });
  for (const secret of ["reader", "message", "isReadable"]) {
    assert.deepEqual(hiding(secret)[0], { ...wide, ...hidden }, secret);
  }
  for (const secret of ["maker", "csat_skip", "title"]) {
    assert.deepEqual(hiding(secret), [wide, { ...create, ...hidden }], secret);
  }
});
