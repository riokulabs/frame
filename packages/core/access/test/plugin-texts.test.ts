// What the author of a plugin and the app that says yes read about its rights. Each text is compared whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AccessProblem, makeAccess } from "@unpublished/access";
import { allow, type CatalogAction, defineRole } from "@unpublished/contracts";
import { catalog, modelWith, problemsOf } from "./support/desk.ts";

type Options = Parameters<typeof makeAccess>[0];
const check = (more: Partial<Options>) =>
  problemsOf(
    makeAccess({
      ...{ model: modelWith(), catalog, own: [], plugins: [] },
      ...{ shown: () => ({ and: [] }), holdsSecret: () => false, ...more },
    }),
  );
const asking = (grants: unknown, mayUse: readonly string[] = []) => ({
  ...{ key: "csat", package: "@kite/csat", mayUse },
  runsAs: { role: "csat.system", grants },
});
const about = (grants: unknown[], mayUse?: readonly string[]) => check({ plugins: [asking(grants, mayUse)] });
const file = "@kite/csat: plugin.manifest.json";
const invalid = (place: string, message: string, fix: string): AccessProblem => ({
  ...{ code: "access.invalid_rule", message, where: [`${file}: ${place}`] },
  fix: `if the plugin is yours, ${fix} Otherwise tell its author.`,
});
const add = 'add it under "mayUse" for "@kite/csat" in app.config.json, or take the plugin out.';

test("RFC 22 rule 19: a missing yes says all that it would allow", () => {
  const cases: [right: string, could: string][] = [
    ["ticket.read", "read every field of all records of ticket"],
    ["ticket.create", "create records of ticket, with any value in every field"],
    ["ticket.update", "change every field of all records of ticket"],
    ["ticket.delete", "delete all records of ticket"],
    ["ticket.close", "run ticket.close for all records of ticket, with any input"],
    ["report.send", "run report.send with any input"],
  ];
  for (const [right, could] of cases) {
    assert.deepEqual(about([right]), [
      {
        code: "access.needs_yes",
        message:
          `This plugin asks for the right "${right}", which belongs to the app. ` +
          `If the app allows it, this plugin, also in later versions, could ${could}.`,
        ...{ where: [`${file}: runsAs.grants[0]`], fix: add },
      },
    ]);
  }
  const where = { relation: "task.ticket", some: { and: [] } };
  assert.deepEqual(about([{ right: "ticket.read", where }], ["ticket.read"]), [
    {
      code: "access.needs_yes",
      message:
        'This condition looks at records of task, which belongs to the app, so the plugin needs the right "task.read". ' +
        "If the app allows it, this plugin, also in later versions, could read every field of all records of task.",
      ...{ where: [`${file}: runsAs.grants[0].where`], fix: add },
    },
  ]);
});

test("a slip in the yes of the app is named, and the app sees what stands there", () => {
  const cases: [there: string, shown: string | undefined][] = [
    ["ticket.updat", '"ticket.updat"'],
    ["Ticket.update", '"Ticket.update"'],
    ["ticket.update ", '"ticket.update "'],
    ["ticket", undefined],
    // A right of its own, and no slip.
    ["ticket.create", undefined],
  ];
  for (const [there, shown] of cases) {
    const fix =
      shown === undefined
        ? add
        : `correct ${shown} to "ticket.update" under "mayUse" for "@kite/csat" in app.config.json, or take the plugin out.`;
    assert.deepEqual(
      about(["ticket.update"], [there]).map((one) => one.fix),
      [fix],
      there,
    );
  }
  // The other one is a right too, so it was meant.
  const others = catalog.map((one) =>
    one.name === "ticket.reply" ? { ...one, name: "ticket.clone", permissions: ["ticket.clone"] } : one,
  );
  const near = { catalog: others, plugins: [asking(["ticket.close"], ["ticket.clone"])] };
  assert.deepEqual(
    check(near).map((one) => one.fix),
    [add],
  );
});

test("a slip in a grant of a plugin names the right that is close, if there is one", () => {
  const every = 'write "<collection>.read" or the name of one action. There is no sign for "all".';
  const cases: [there: string, close: string | undefined][] = [
    ["ticket.reed", "ticket.read"],
    ["tickets.read", "ticket.read"],
    ["ticket.read ", "ticket.read"],
    ["ticket.clos", "ticket.close"],
    ["invoice.read", undefined],
  ];
  for (const [there, close] of cases) {
    const fix =
      close === undefined
        ? every
        : `write "${close}" if you mean that, or another "<collection>.read" or the name of one action. There is no sign for "all".`;
    assert.deepEqual(about([there], ["ticket.read", "ticket.close"]), [
      invalid("runsAs.grants[0]", `No collection and no action gives the right "${there}".`, fix),
    ]);
  }
  // The author of the app gets all rights of that collection.
  const known = ["read", "create", "update", "delete", "restore", "close", "reply"].map((name) => `"ticket.${name}"`);
  const value = defineRole("agent", { grants: [allow("ticket.reed")] });
  assert.deepEqual(check({ own: [{ file: "access/a.ts", name: "agent", value }] }), [
    {
      ...{ code: "access.invalid_rule", message: 'No collection and no action gives the right "ticket.reed".' },
      ...{ where: ["access/a.ts: agent: grants[0].right"] },
      fix: `write one of these: ${known.join(", ")}. There is no sign for "all".`,
    },
  ]);
});

test("RFC 11 rule 44: a right that is close is not named if it holds a secret", () => {
  const holdsSecret = (text: string) => text.includes("ticket.close");
  const [problem, ...others] = check({ holdsSecret, plugins: [asking(["ticket.clos"], ["ticket.clos"])] });
  assert.equal(others.length, 0);
  assert.equal(problem?.message, "The text of the problem is left out, because it contains a secret.");
  assert.doesNotMatch(JSON.stringify(problem), /ticket\.clos/u);
});

test("a mistake in a manifest can be corrected by its author only, and says so", () => {
  const grant = { right: "ticket.update", fields: ["nothing"] };
  assert.deepEqual(about([grant], ["ticket.update"]), [
    invalid(
      "runsAs.grants[0].fields[0]",
      'ticket has no field "nothing".',
      'correct the name. One that a plugin added begins with the key of the plugin, such as "csat_skip".',
    ),
  ]);
  assert.deepEqual(about([{ right: "csat.survey.read", where: { field: "answer", op: "eq", value: 7 } }]), [
    invalid(
      "runsAs.grants[0].where.value",
      "7 cannot stand here. Expected: a text.",
      "correct this part of the condition.",
    ),
  ]);
  const many = { field: "answer", op: "in", value: Array.from({ length: 100 }, (_, index) => `t${index}`) };
  const grants = Array.from({ length: 11 }, () => ({ right: "csat.survey.read", where: many }));
  const [together, ...others] = about(grants);
  assert.equal(others.length, 0);
  assert.equal(
    together?.fix,
    "if the plugin is yours, compare with a field or an attribute in place of a long list, or follow fewer relations. Otherwise tell its author.",
  );
});

test("RFC 22 rule 18: an attribute in a manifest is refused with the reason", () => {
  const value = { attribute: "teams" };
  const reason = "A plugin cannot use an attribute, because it is no member.";
  const fix = "take this comparison out, or compare with a value that stands in the manifest.";
  for (const [where, place] of [
    [{ field: "team", op: "in", value }, "value"],
    [{ and: [{ not: { field: "team", op: "in", value } }] }, "and[0].not.value"],
  ] as const) {
    assert.deepEqual(about([{ right: "ticket.read", where }], ["ticket.read"]), [
      invalid(`runsAs.grants[0].where.${place}`, reason, fix),
    ]);
  }
});

test("RFC 22 rule 21: an action of a plugin without its role says where the slip is", () => {
  const [first] = catalog;
  assert.ok(first !== undefined);
  const name = "csat.survey.sweep";
  const run = (runsAs: string, plugins: Options["plugins"]) => {
    const action: CatalogAction = { ...first, name, owner: "csat", source: "code", permissions: [name], runsAs };
    return check({ catalog: [...catalog, action], plugins });
  };
  const refused = (runsAs: string, fix: string): AccessProblem => ({
    ...{ code: "access.invalid_rule", message: `There is no role "${runsAs}" for this action.` },
    where: [`csat (@kite/csat): ${name}: runsAs`],
    fix: `if the plugin is yours, ${fix} Otherwise tell its author.`,
  });
  const without = { key: "csat", package: "@kite/csat", mayUse: [] };
  const manifest = 'add "runsAs" with the role "csat.system" to plugin.manifest.json.';
  assert.deepEqual(run("csat.sytem", [asking([])]), [refused("csat.sytem", 'write "csat.system".')]);
  assert.deepEqual(run("csat.system", [without]), [refused("csat.system", manifest)]);
  assert.deepEqual(run("csat.sytem", [without]), [refused("csat.sytem", `write "csat.system", and ${manifest}`)]);
});
