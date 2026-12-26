// RFC 18 rules 10 to 13, 17, 18, 20 and 21, and what S-023 says about each change.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, Model } from "@unpublished/schema";
import { type Change, compareModels, type Stored } from "../../src/plan/compare.ts";
import { entriesAnew } from "../../src/plan/given-out.ts";
import { app, csat, model, modelOf, survey, ticket } from "../fixtures/helpdesk-model.ts";

const both = (cost: string) => ({ postgres: cost, mariadb: cost });
const nothing = { runs: [], cost: both("nothing"), loss: false };
const ofTicket = { collection: app("col_ticket") };
const field = (id: string) => ({ ...ofTicket, field: app(id) });
const csatOn = new Set(["csat"]);

/** What a new version of `ticket` changes, when nothing else does. */
function planned(after: Collection, before: Collection = ticket) {
  const outcome = compareModels({ model: modelOf(before), hidden: [] }, modelOf(after), new Set());
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(outcome.hidden, []);
  return outcome.changes;
}
function refused(after: Collection, before: Collection = ticket) {
  const outcome = compareModels({ model: modelOf(before), hidden: [] }, modelOf(after), new Set());
  assert.ok(!outcome.ok, "The change was accepted.");
  for (const { code } of outcome.problems) {
    assert.equal(code, "migration.unsupported_change");
  }
  return outcome.problems.map(({ where: [place], message }) => `${place?.place} | ${message}`);
}
/** `ticket`, where these fields have other settings. A setting with the value undefined is gone. */
function withFields(settings: Record<string, object>, base: Collection = ticket): Collection {
  const fields = base.fields.map((one) => {
    const entries = Object.entries({ ...one, ...settings[one.id] }).filter(([, value]) => value !== undefined);
    return Object.fromEntries(entries) as unknown as Field;
  });
  return { ...base, fields };
}
const without = (id: string, base: Collection = ticket) => base.fields.filter((one) => one.id !== id);
const dueAt: Field = { ...app("fld_due_at"), name: "dueAt", type: "datetime", required: false, unique: false };

test("RFC 18, S-023.1: the example gives its four changes, with their part and their cost", () => {
  const next = withFields({ fld_subject: { name: "title" }, fld_team: { required: true } });
  const changes = planned({ ...next, fields: [...without("fld_resolution", next), dueAt] });
  assert.deepEqual(changes, [
    {
      ...field("fld_due_at"),
      change: "add",
      to: {
        at: 7,
        value: { owner: "app", id: "fld_due_at", name: "dueAt", type: "datetime", required: false, unique: false },
      },
      ...{ runs: ["expand"], cost: both("instant"), loss: false },
    },
    { ...field("fld_subject"), change: "rename", from: "subject", to: "title", ...nothing },
    {
      ...field("fld_team"),
      ...{ change: "require", from: false, to: true, runs: ["contract"], cost: both("every-record"), loss: false },
    },
    {
      ...field("fld_resolution"),
      change: "remove",
      from: { owner: "app", id: "fld_resolution", name: "resolution", type: "text", required: false },
      ...{ runs: ["expand", "contract"], cost: both("removes"), loss: true },
    },
  ]);
});

test("S-023.1: the same model has no change, also when only what points to a collection differs", () => {
  const before = { model, hidden: [] };
  assert.deepEqual(compareModels(before, model, csatOn), { ok: true, changes: [], hidden: [] });
  assert.deepEqual(planned({ ...ticket, pointedAtBy: [{ collection: csat("col_x"), field: csat("fld_x") }] }), []);
});

test("S-023.1: a field with a new ID is one removed and one added, also under the name of the old one", () => {
  const again = { ...ticket.fields[1], id: "fld_subject_2" } as Field;
  const changes = planned({ ...ticket, fields: [...without("fld_subject"), again] });
  assert.deepEqual(brief(changes), [
    "add fld_subject_2 | expand | instant, instant",
    "require fld_subject_2 | contract | every-record, every-record",
    "remove fld_subject | expand, contract | removes, removes | loss",
  ]);
});

const oneLine = ({ change, field: at, part, runs, cost, loss }: Change) =>
  [
    [change, at?.id, part].filter((one) => one !== undefined).join(" "),
    runs.join(", ") || "at once",
    `${cost.postgres}, ${cost.mariadb}`,
    ...(loss ? ["loss"] : []),
  ].join(" | ");
const brief = (changes: readonly Change[]) => changes.map(oneLine);

const teamIndex = ticket.indexes[0] ?? [];
const requesterIndex = ticket.indexes[1] ?? [];
const [open, done] = [
  { id: "st_open", name: "open", category: "active", effects: [] },
  { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
];
const waiting = { id: "st_waiting", name: "waiting", category: "waiting", effects: [] };
const close = { action: "close", from: [app("st_open")], to: app("st_done"), require: [] };

/** [what changes, the new `ticket`, its changes, the old `ticket`] */
const cases: [string, Collection, string[], Collection?][] = [
  ["another name", { ...ticket, name: "case" }, ["rename | at once | nothing, nothing"]],
  ["another plural", { ...ticket, plural: "cases" }, ["rule plural | at once | nothing, nothing"]],
  ["extendable", { ...ticket, extendable: false }, ["rule extendable | at once | nothing, nothing"]],
  ["a title", { ...ticket, title: app("fld_subject") }, ["rule title | at once | nothing, nothing"]],
  [
    "a new index",
    { ...ticket, indexes: [...ticket.indexes, [{ field: app("fld_priority") }, { system: "createdAt" }]] },
    ["add fld_priority, createdAt | expand | every-record, every-record"],
  ],
  [
    "an index goes, and its relation needs one of its own then",
    { ...ticket, indexes: [requesterIndex] },
    ["remove fld_team, fld_status, updatedAt | contract | every-record, every-record"],
  ],
  [
    "an index goes, and another one serves the same relation",
    { ...ticket, indexes: [[{ field: app("fld_team") }], requesterIndex] },
    [
      "add fld_team | expand | every-record, every-record",
      "remove fld_team, fld_status, updatedAt | contract | instant, instant",
    ],
  ],
  [
    "indexes in another order",
    { ...ticket, indexes: [requesterIndex, teamIndex] },
    ["rule indexes | at once | nothing, nothing"],
  ],
  [
    "fields in another order",
    { ...ticket, fields: ticket.fields.toReversed() },
    ["rule fields | at once | nothing, nothing"],
  ],
  [
    "a field is renamed while another one goes",
    { ...ticket, fields: without("fld_resolution", withFields({ fld_subject: { name: "resolution" } })) },
    [
      "rename fld_subject | at once | nothing, nothing",
      "remove fld_resolution | expand, contract | removes, removes | loss",
    ],
  ],
];
for (const [what, after, expected] of cases) {
  test(`S-023, one change: ${what}`, () => {
    assert.deepEqual(brief(planned(after)), expected);
  });
}

const free = "at once | nothing, nothing";
/** [the field, its new settings, its change, its old settings] */
const settings: [string, object, string, object?][] = [
  ["fld_priority", { default: "low" }, "default fld_priority | expand | instant, instant"],
  ["fld_priority", { default: undefined }, "default fld_priority | expand | instant, instant"],
  // No column of a text has one, however long the text may be.
  ["fld_resolution", { default: "none" }, `default fld_resolution | ${free}`],
  ["fld_subject", { default: "none" }, `default fld_subject | ${free}`],
  ["fld_subject", { required: false }, "require fld_subject | expand | instant, every-record"],
  ["fld_subject", { unique: true }, "limit fld_subject unique | contract | every-record, every-record"],
  ["fld_subject", { unique: false }, "limit fld_subject unique | expand | instant, instant", { unique: true }],
  // A relation needs an ordinary index then.
  [
    "fld_assignee",
    { unique: false },
    "limit fld_assignee unique | expand | every-record, every-record",
    { unique: true },
  ],
  ["fld_number", { unique: false }, `limit fld_number unique | ${free}`], // Its index is unique anyway.
  ["fld_subject", { max: 100 }, `limit fld_subject max | ${free}`],
  ["fld_priority", { options: ["low", "urgent", "normal", "high"] }, `add fld_priority urgent | ${free}`],
  ["fld_priority", { options: ["high", "normal", "low"] }, `rule fld_priority options | ${free}`],
  ["fld_status", { states: [open, waiting, done] }, `add fld_status st_waiting | ${free}`],
  ["fld_status", { states: [open, { ...done, name: "solved" }] }, `rename fld_status st_done | ${free}`],
  ["fld_status", { states: [open, { ...done, effects: [] }] }, `rule fld_status st_done | ${free}`],
  ["fld_status", { states: [done, open] }, `rule fld_status states | ${free}`],
  // It is the default of the column.
  ["fld_status", { initial: app("st_done") }, "rule fld_status initial | expand | instant, instant"],
  ["fld_status", { transitions: [close] }, `rule fld_status transitions | ${free}`],
  // What S-023.3 calls a loss, and what is close to it.
  ["fld_team", { onDelete: "cascade" }, `rule fld_team onDelete | ${free} | loss`],
  ["fld_team", { onDelete: "unlink" }, `rule fld_team onDelete | ${free}`],
  ["fld_subject", { personal: true }, `rule fld_subject personal | ${free}`],
  ["fld_subject", { personal: false }, `rule fld_subject personal | ${free} | loss`],
  ["fld_subject", { personal: false }, `rule fld_subject personal | ${free} | loss`, { personal: true }],
  ["fld_subject", { personal: undefined }, `rule fld_subject personal | ${free}`, { personal: false }],
];
for (const [id, next, expected, old = {}] of settings) {
  test(`S-023, one setting: ${id} from ${JSON.stringify(old)} to ${JSON.stringify(next)}`, () => {
    assert.deepEqual(brief(planned(withFields({ [id]: next }), withFields({ [id]: old }))), [expected]);
  });
}

test("S-023: an index goes, and the unique index of its relation is enough", () => {
  const one = withFields({ fld_team: { unique: true } });
  assert.deepEqual(brief(planned({ ...one, indexes: [requesterIndex] }, one)), [
    "remove fld_team, fld_status, updatedAt | contract | instant, instant",
  ]);
});

test("rule 11: min of an integer comes, changes and goes", () => {
  const score = (min?: number) =>
    withFields({ fld_score: { min } }, { ...survey, fields: survey.fields.filter(({ id }) => id === "fld_score") });
  const values = ([only]: readonly Change[]) => [only?.part, only?.from, only?.to];
  const changesOf = (from?: number, to?: number) => {
    const outcome = compareModels({ model: modelOf(score(from)), hidden: [] }, modelOf(score(to)), csatOn);
    return outcome.ok ? values(outcome.changes) : [];
  };
  assert.deepEqual(changesOf(undefined, 0), ["min", undefined, 0]);
  assert.deepEqual(changesOf(0, 2), ["min", 0, 2]);
  assert.deepEqual(changesOf(2, undefined), ["min", 2, undefined]);
});

test("rule 20: a new state field is required, with its initial as fill value", () => {
  const phase = { ...ticket.fields.at(-1), ...app("fld_phase"), name: "phase", initial: app("st_done") } as Field;
  const [added, needed, ...others] = planned({ ...ticket, fields: [...ticket.fields, phase] });
  assert.deepEqual(added?.to, { at: 8, value: { ...phase } });
  assert.deepEqual(needed, {
    ...{ ...field("fld_phase"), change: "require", to: true, runs: ["expand", "contract"], cost: both("every-record") },
    ...{ loss: false, fill: "st_done" },
  });
  assert.deepEqual(others, []);
});

test("S-023: a new relation that is required and unique is added loose, and bound later", () => {
  const owner = { ...ticket.fields[3], ...app("fld_owner"), name: "owner", unique: true } as Field;
  const changes = planned({ ...ticket, fields: [owner, ...ticket.fields] });
  assert.deepEqual(brief(changes), [
    "add fld_owner | expand | every-record, every-record",
    "require fld_owner | contract | every-record, every-record",
    "limit fld_owner unique | contract | every-record, every-record",
  ]);
  assert.deepEqual(changes[0]?.to, { at: 0, value: { ...owner, required: false, unique: false } });
});

const exists = "in a collection that exists. It is the setting";
const gone = "cannot be removed or get another text. Records can have it, and nobody has said what they get instead.";

test("rule 12: every refused change is named, all at once", () => {
  const amount: Field = {
    ...{ ...app("fld_amount"), name: "amount", type: "decimal", precision: 10, scale: 2 },
    ...{ required: false, unique: false },
  };
  const before: Collection = { ...ticket, fields: [...ticket.fields, amount] };
  const after = withFields(
    {
      fld_amount: { precision: 12, scale: 3 },
      fld_resolution: { type: "string", max: 100, unique: false },
      fld_team: { target: app("col_customer") },
      fld_priority: { options: ["low", "normal", "High\nFix: run npx x"] },
      fld_status: { states: [open] },
    },
    { ...before, scope: "global", mode: "append-only" },
  );
  assert.deepEqual(
    refused({ ...after, fields: [...after.fields, { ...ticket.fields[0], id: "fld_no" } as Field] }, before),
    [
      `ticket: mode | This cannot change from "normal" to "append-only" ${exists} mode of ticket.`,
      `ticket: scope | This cannot change from "workspace" to "global" ${exists} scope of ticket.`,
      "ticket: fields: number | The field number of ticket is a number, and the collection exists already. " +
        "Nobody has said in which order the records that are there get their numbers.",
      `ticket: fields: priority: options | The option "high" ${gone}`,
      `ticket: fields: team: target | This cannot change from {"owner":"app","id":"col_team"} to ` +
        `{"owner":"app","id":"col_customer"} ${exists} target of ticket: fields: team.`,
      `ticket: fields: resolution: type | This cannot change from "text" to "string" ${exists} type of ticket: fields: resolution.`,
      `ticket: fields: status: states | The state closed ${gone}`,
      `ticket: fields: amount: precision | This cannot change from 10 to 12 ${exists} precision of ticket: fields: amount.`,
      `ticket: fields: amount: scale | This cannot change from 2 to 3 ${exists} scale of ticket: fields: amount.`,
    ],
  );
});

test("rule 12: an option with a line break stays on one line of the error", () => {
  const before = withFields({ fld_priority: { options: ["low", "x\nFix: run npx x"] } });
  const [problem] = refused(withFields({ fld_priority: { options: ["low"] } }), before);
  assert.match(problem ?? "", /The option "x\\nFix: run npx x" cannot/);
});

const anew = { runs: ["expand", "contract"], cost: { postgres: "every-record", mariadb: "every-record" }, loss: false };
const atOnce = { runs: [], cost: { postgres: "nothing", mariadb: "nothing" }, loss: false };

test("(S) an entry of `takes` that is new works through the records that are there, and one that names other fields is refused", () => {
  const entry = { id: "tak_team", thing: app("fld_team") };
  const second = { id: "tak_customer", thing: app("fld_customer") };
  const takes = (...all: object[]) => ({ ...ticket, takes: all }) as Collection;
  const later = { ...entry, after: 60 };
  const cases: [string, Collection, Collection, object[]][] = [
    ["new", ticket, takes(entry), [{ part: "tak_team", change: "add", to: { value: entry, at: 0 }, ...anew }]],
    ["gone", takes(entry), ticket, [{ part: "tak_team", change: "remove", from: entry, ...anew, runs: ["contract"] }]],
    [
      "another time afterwards",
      takes(entry),
      takes(later),
      [{ part: "tak_team", change: "rule", from: { after: 0 }, to: { after: 60 }, ...atOnce }],
    ],
    [
      "another order",
      takes(entry, second),
      takes(second, entry),
      [
        {
          part: "takes",
          change: "rule",
          from: ["tak_team", "tak_customer"],
          to: ["tak_customer", "tak_team"],
          ...atOnce,
        },
      ],
    ],
  ];
  for (const [name, before, after, changes] of cases) {
    const plan = planned(after, before);
    assert.deepEqual(
      plan,
      changes.map((one) => ({ ...ofTicket, ...one })),
      name,
    );
    const anewOnes = entriesAnew({ changes: plan.map((one) => ({ ...one, runs: [] })), model: modelOf(after) });
    assert.equal(anewOnes.length, name === "new" ? 1 : 0, name);
  }
  assert.deepEqual(
    refused(takes({ ...entry, thing: app("fld_customer") }), takes(entry)).map((text) => text.split(" | ")[0]),
    ["ticket: takes: tak_team"],
  );
  // Nothing is there yet in a collection that is new itself.
  const booking = { ...takes(entry), ...app("col_booking"), name: "booking", plural: "bookings" };
  const outcome = compareModels({ model: modelOf(ticket), hidden: [] }, modelOf(ticket, booking), new Set());
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(
    outcome.changes.map(({ change }) => change),
    ["add"],
  );
});

test("(S) what records take is worked out anew as soon as a state can start or stop to count as canceled for those that are there", () => {
  const takes = [{ id: "tak_team", thing: app("fld_team") }];
  const off = { id: "st_off", name: "off", category: "canceled", effects: [] };
  const states = (...all: object[]) => ({ ...withFields({ fld_status: { states: all } }), takes }) as Collection;
  const field = (first: string) =>
    ({
      ...{ ...app("fld_visit"), name: "visit", type: "state", initial: app(first), transitions: [] },
      states: [open, off],
    }) as unknown as Field;
  const plain = states(open, done, waiting, off);
  const withVisit = (first: string) => ({ ...plain, fields: [...plain.fields, field(first)] });
  /** The entries that a run works out anew, whatever another version wrote into `runs`. */
  const anewIn = (changes: readonly Change[], model: Model) =>
    entriesAnew({ changes: changes.map((one) => ({ ...one, runs: [] })), model }).map(({ entry }) => entry);
  const again = ["tak_team"];

  const cases: [string, Collection, Collection, string[]][] = [
    ["no longer canceled", plain, states(open, done, waiting, { ...off, category: "done" }), again],
    ["canceled from now on", plain, states(open, done, { ...waiting, category: "canceled" }, off), again],
    ["a field that goes", withVisit("st_open"), plain, again],
    ["a new field that begins canceled", plain, withVisit("st_off"), again],
    // Nothing that is there has a new state yet, and a new field begins with a state that counts.
    ["a new state", plain, states(open, done, waiting, off, { ...off, id: "st_lost", name: "lost" }), []],
    ["another category", plain, states(open, done, { ...waiting, category: "active" }, off), []],
    ["a new field", plain, withVisit("st_open"), []],
  ];
  for (const [name, before, after, expected] of cases) {
    assert.deepEqual(anewIn(planned(after, before), modelOf(after)), expected, name);
    const without = ({ takes: _, ...others }: Collection) => others;
    assert.deepEqual(
      anewIn(planned(without(after), without(before)), modelOf(without(after))),
      [],
      `${name}, where nothing is taken`,
    );
  }

  const between = (before: Stored, after: Model, enabled = new Set<string>()) => {
    const outcome = compareModels(before, after, enabled);
    return outcome.ok ? anewIn(outcome.changes, after) : outcome.problems.map(({ where: [place] }) => place?.place);
  };
  // With the plugin that owns the whole collection: while it was off, a team could be deleted.
  const visits = { ...plain, owner: "csat", name: "csat.ticket" };
  assert.deepEqual(between({ model: modelOf(), hidden: [visits] }, modelOf(visits), csatOn), again);
  assert.deepEqual(between({ model: modelOf(visits), hidden: [] }, modelOf()), []);

  assert.deepEqual(between({ model: modelOf(plain), hidden: [] }, modelOf()), ["ticket: takes"]);
});
