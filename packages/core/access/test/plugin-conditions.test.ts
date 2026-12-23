// What a condition in a manifest may look at without a yes of the app (RFC 22 rule 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccess } from "@unpublished/access";
import type { Field, Model } from "@unpublished/schema";
import { catalog, collection, link, modelWith, problemsOf, text, ticketFields } from "./support/desk.ts";

const from = (name: string, field: string, owner = "csat") => ({
  ...{ collection: { owner, id: `col_${name}` }, field: { owner, id: `fld_${field}` } },
});
const toOwn = (name: string, target: string): Field =>
  ({ ...link(name, "ticket", "csat"), target: { owner: "csat", id: `col_${target}` } }) as Field;
const [ticketIn, ...others] = modelWith(ticketFields).collections;
assert.ok(ticketIn !== undefined);
/** A survey is about a ticket, has an author, and notes point to it. */
const model: Model = {
  ...modelWith(),
  collections: [
    { ...ticketIn, pointedAtBy: [...ticketIn.pointedAtBy, from("survey", "about")] },
    ...others.filter(({ owner }) => owner === "app"),
    {
      ...collection(
        "csat.survey",
        [
          text("answer", "csat"),
          link("about", "ticket", "csat"),
          link("author", "member", "csat"),
          toOwn("squad", "team"),
        ],
        "csat",
      ),
      pointedAtBy: [from("note", "survey")],
    },
    // It has the ID of the collection "team" of the app.
    collection("csat.team", [text("name", "csat")], "csat"),
    collection("csat.note", [text("body", "csat"), toOwn("survey", "survey")], "csat"),
  ],
};
const [create] = catalog;
assert.ok(create !== undefined);
const all = [
  ...catalog,
  ...["csat.survey.update"].map((name) => ({
    ...{ ...create, name, owner: "csat", permissions: [name], target: "id" },
    input: {
      id: { type: "id", settings: { collection: "csat.survey" }, required: true, nullable: false, notEmpty: false },
    } as const,
  })),
];
const checked = (grant: object, mayUse: readonly string[]) =>
  problemsOf(
    makeAccess({
      ...{ model, catalog: all, own: [], holdsSecret: () => false, shown: () => ({ and: [] }) },
      plugins: [{ key: "csat", package: "@kite/csat", runsAs: { role: "csat.system", grants: [grant] }, mayUse }],
    }),
  );

const own = { field: "answer", op: "eq", value: "bad" };
const unpaid = { field: "billingNotes", op: "eq", value: "unpaid" };
const about = (some: object) => ({ relation: "about", some });
const tasks = (word: string, inside: object) => ({ relation: "task.ticket", [word]: inside });
const done = { field: "state", op: "eq", value: "done" };
type Case = [what: string, grant: object, needs: [place: string, right: string][], given?: string[]];
const reading = (where: object) => ({ right: "csat.survey.read", where });
const cases: Case[] = [
  ["its own field", reading(own), []],
  ["its own relation by itself", reading({ or: [{ field: "about", op: "isEmpty" }, { not: own }] }), []],
  ["its own records from the other side", reading({ relation: "csat.note.survey", none: { and: [] } }), []],
  [
    "its own collection with an ID that others use too",
    reading({ relation: "squad", some: { field: "name", op: "isEmpty" } }),
    [],
  ],
  ["a field of others", reading(about(unpaid)), [[".where.some", "ticket.read"]]],
  ["whether a record of others exists", reading(about({ and: [] })), [[".where", "ticket.read"]]],
  [
    "only a field that it added itself",
    reading(about({ field: "csat.skip", op: "isEmpty" })),
    [[".where.some", "ticket.read"]],
  ],
  ["below not and and", reading({ not: { and: [own, about(unpaid)] } }), [[".where.not.and[1].some", "ticket.read"]]],
  ["below or, twice", reading({ or: [about(unpaid), about({ not: unpaid })] }), [[".where.or[0].some", "ticket.read"]]],
  [
    "existence before a comparison",
    reading({ and: [about({ and: [] }), about(unpaid)] }),
    [[".where.and[1].some", "ticket.read"]],
  ],
  [
    "a member",
    reading({ relation: "author", some: { field: "id", op: "isEmpty" } }),
    [[".where.some", "core.member.read"]],
  ],
  [
    "a second relation, and the record on the way",
    reading(about({ relation: "team", some: { field: "name", op: "eq", value: "Red" } })),
    [
      [".where", "ticket.read"],
      [".where.some.some", "team.read"],
    ],
  ],
  ...["some", "every", "none"].map(
    (word): Case => [
      `${word} of the other side`,
      reading(about(tasks(word, done))),
      [[`.where.some.${word}`, "task.read"]],
      ["ticket.read"],
    ],
  ),
  [
    "over its own record to others",
    {
      ...{ right: "csat.note.read", where: { relation: "survey", some: about(unpaid) } },
    },
    [[".where.some.some", "ticket.read"]],
  ],
  [
    "what it may change to",
    { right: "csat.survey.update", where: own, check: about(unpaid) },
    [[".check.some", "ticket.read"]],
  ],
  [
    "both moments",
    { right: "csat.survey.update", where: about(unpaid), check: about(unpaid) },
    [
      [".where.some", "ticket.read"],
      [".check.some", "ticket.read"],
    ],
  ],
  ["one moment for both", { right: "csat.survey.update", where: about(unpaid) }, [[".where.some", "ticket.read"]]],
  [
    "a right of others that is no reading",
    { right: "ticket.update", where: unpaid },
    [[".where", "ticket.read"]],
    ["ticket.update"],
  ],
  [
    "its own records behind a right of others",
    { right: "ticket.update", where: { relation: "csat.survey.about", some: own } },
    [],
    ["ticket.update"],
  ],
];
for (const [what, grant, needs, given = []] of cases) {
  test(`RFC 22 rule 19: the yes for a condition of a plugin about ${what}`, () => {
    const places = (mayUse: readonly string[]) =>
      checked(grant, mayUse).map(({ code, where, message }) => [
        ...[code, where[0]?.replace("@kite/csat: plugin.manifest.json: runsAs.grants[0]", "")],
        /needs the right "([^"]+)"/u.exec(message)?.[1],
      ]);
    assert.deepEqual(
      places(given),
      needs.map(([place, right]) => ["access.needs_yes", place, right]),
    );
    assert.deepEqual(places([...given, ...needs.map(([, right]) => right)]), []);
  });
}

test("RFC 22 rule 19: what the app reads about a condition, and a right that is missing itself is named once", () => {
  assert.deepEqual(checked(reading(about(unpaid)), ["ticket.update", "ticket", "team.read"]), [
    {
      code: "access.needs_yes",
      message:
        'This condition looks at records of ticket, which belongs to the app, so the plugin needs the right "ticket.read".' +
        " If the app allows it, this plugin, also in later versions, could read every field of all records of ticket.",
      where: ["@kite/csat: plugin.manifest.json: runsAs.grants[0].where.some"],
      fix: 'add it under "mayUse" for "@kite/csat" in app.config.json, or take the plugin out.',
    },
  ]);
  assert.deepEqual(
    checked({ right: "ticket.read", where: unpaid }, []).map(({ where }) => where),
    [["@kite/csat: plugin.manifest.json: runsAs.grants[0]"]],
  );
});

test("RFC 22 rule 18: whoever writes a wrong `except` in a manifest reads how it is written there", () => {
  assert.deepEqual(checked({ right: "csat.survey.read", fields: { except: "answer" } }, []), [
    {
      code: "access.invalid_rule",
      message: "This is no list of fields.",
      where: ["@kite/csat: plugin.manifest.json: runsAs.grants[0].fields"],
      fix: 'if the plugin is yours, write a list of names, or an object such as { "except": ["answer"] }. Otherwise tell its author.',
    },
  ]);
});
