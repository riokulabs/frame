// RFC 49 rules 21 to 25 and 30: the fields of a plugin while it goes and comes back.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { hashOfMigration } from "../../src/plan/migration.ts";
import { finishMigration, type Migration } from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import {
  agent,
  appWith,
  byExample,
  byNps,
  byRank,
  bySkip,
  colTicket,
  finished,
  hiddenIn,
  ofCsat,
  plan,
  rank,
  type Step,
  skip,
  subject,
  ticket,
} from "../support/hidden-fields.ts";

const both = (cost: string) => ({ postgres: cost, mariadb: cost });
/** Such as `hide csat fld_cs_skp`. A part or a loss stands behind it. */
const inShort = ({ changes }: Pick<Migration, "changes">) =>
  changes.map(({ change, collection, field, part, loss }) =>
    [change, (field ?? collection).owner, (field ?? collection).id, part, loss ? "LOSS" : undefined]
      .filter((one) => one !== undefined)
      .join(" "),
  );
const codesOf = (outcome: Awaited<ReturnType<typeof plan>>) =>
  outcome.ok ? [] : outcome.problems.map(({ code }) => code);

test("S-073.3: a plugin is added, disabled and back: the whole file each time", async (t) => {
  const folder = await appWith(t, [[ticket([])], {}]);
  const [with_, without] = [ticket(ofCsat, [bySkip]), ticket([])];
  const spot = (id: string) => ({ collection: colTicket, field: csat(id) });
  const first = await finished(folder, [with_], byExample);
  assert.deepEqual(Object.keys(first), [
    ...["format", "after", "changes", "adopted", "packages", "model", "hidden", "hash"],
  ]);

  const second = await finished(folder, [without], {});
  const { hash, ...content } = second;
  assert.deepEqual(Object.keys(second), [
    ...["format", "after", "changes", "adopted", "packages", "model", "hidden", "hiddenFields", "hash"],
  ]);
  assert.deepEqual(content, {
    ...{ format: 1, after: first.hash, adopted: [], packages: byExample, model: realModel(without), hidden: [] },
    changes: [
      {
        ...{ collection: colTicket, part: "csat.fld_cs_skp, createdAt", change: "remove", from: bySkip },
        ...{ runs: ["contract"], cost: both("instant"), loss: false },
      },
      { ...spot("fld_cs_agt"), change: "hide", runs: ["expand"], cost: both("instant"), loss: false },
      { ...spot("fld_cs_skp"), change: "hide", runs: ["expand"], cost: both("instant"), loss: false },
    ],
    hiddenFields: hiddenIn(colTicket, agent, skip),
  });
  assert.equal(hash, hashOfMigration(content));

  const { hash: _, ...third } = await finished(folder, [with_], byExample);
  assert.deepEqual(third, {
    ...{ format: 1, after: hash, adopted: [], packages: byExample, model: realModel(with_), hidden: [] },
    changes: [
      { ...spot("fld_cs_agt"), change: "show", runs: ["contract"], cost: both("every-record"), loss: false },
      { ...spot("fld_cs_skp"), change: "show", runs: ["expand"], cost: both("instant"), loss: false },
      {
        ...{ collection: colTicket, part: "csat.fld_cs_skp, createdAt", change: "add", to: { at: 0, value: bySkip } },
        ...{ runs: ["expand"], cost: both("every-record"), loss: false },
      },
    ],
  });
});

test("rule 21: while it stays disabled, the fields stay, and nothing has to be planned", async (t) => {
  const folder = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([])], {}]);
  assert.deepEqual(await plan(folder, [ticket([])], {}), { ok: true });
  const body: Field = { ...subject, ...app("fld_body"), name: "body" };
  const next = await finished(folder, [ticket([], [], [subject, body])], {});
  assert.deepEqual([inShort(next), next.packages], [["add app fld_body"], byExample]);
  assert.deepEqual(next.hiddenFields, hiddenIn(colTicket, agent, skip));
});

test("rule 23: two plugins go together, and come back one after the other, in both orders", async (t) => {
  const all: Step = [[ticket([...ofCsat, rank], [bySkip, byRank])], { ...byExample, ...byNps }];
  const alone: Record<string, Step> = {
    csat: [[ticket(ofCsat, [bySkip])], byExample],
    nps: [[ticket([rank], [byRank])], byNps],
  };
  const comesBack: Record<string, string[]> = {
    csat: ["show csat fld_cs_agt", "show csat fld_cs_skp", "add app col_ticket csat.fld_cs_skp, createdAt"],
    nps: ["show nps fld_np_rnk", "add app col_ticket nps.fld_np_rnk"],
  };
  for (const [first, last, stays] of [
    ["csat", "nps", [rank]],
    ["nps", "csat", [agent, skip]],
  ] as const) {
    const folder = await appWith(t, all);
    const gone = await finished(folder, [ticket([])], {});
    assert.deepEqual(gone.hiddenFields, hiddenIn(colTicket, agent, skip, rank));
    assert.deepEqual(gone.packages, { ...byExample, ...byNps });
    const one = await finished(folder, ...(alone[first] as Step));
    assert.deepEqual([inShort(one), one.hiddenFields], [comesBack[first], hiddenIn(colTicket, ...stays)]);
    const two = await finished(folder, ...all);
    assert.deepEqual([inShort(two), two.hiddenFields], [comesBack[last], undefined]);
    assert.deepEqual(two.model, realModel(...all[0]));
  }
});

test("rule 23: a hidden collection has only what its owner wrote, and the rest comes back after it", async (t) => {
  const score: Field = { ...csat("fld_score"), name: "score", type: "integer", required: false, unique: false };
  const alone = realCollection(csat("col_survey"), "csat.survey", [score]);
  const survey = { ...alone, fields: [score, rank], indexes: [byRank] };
  const folder = await appWith(t, [[survey, ticket([])], { ...byExample, ...byNps }]);
  const gone = await finished(folder, [ticket([])], {});
  assert.deepEqual(inShort(gone), [
    ...["hide csat col_survey", "remove csat col_survey nps.fld_np_rnk", "hide nps fld_np_rnk"],
  ]);
  assert.deepEqual([gone.hidden, gone.hiddenFields], [[alone], hiddenIn(csat("col_survey"), rank)]);
  const owner = await finished(folder, [alone, ticket([])], byExample);
  assert.deepEqual([inShort(owner), owner.hiddenFields], [["show csat col_survey"], gone.hiddenFields]);
  const other = await finished(folder, [survey, ticket([])], { ...byExample, ...byNps });
  assert.deepEqual(inShort(other), ["show nps fld_np_rnk", "add csat col_survey nps.fld_np_rnk"]);
});

test("rules 22 and 24: a field that the new version does not have is a loss, enabled or back", async (t) => {
  const confirm = [{ collection: colTicket, field: csat("fld_cs_agt"), change: "remove" as const }];
  const enabled = await appWith(t, [[ticket(ofCsat)], byExample]);
  const back = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([])], {}]);
  for (const [folder, changes] of [
    [enabled, ["remove csat fld_cs_agt LOSS"]],
    [back, ["show csat fld_cs_agt", "show csat fld_cs_skp", "remove csat fld_cs_agt LOSS"]],
  ] as const) {
    const planned = await plan(folder, [ticket([skip])], byExample);
    assert.ok(planned.ok && planned.migration !== undefined);
    assert.deepEqual(inShort(planned.migration), changes);
    const open = await finishMigration(folder, { slug: "step" });
    assert.deepEqual(!open.ok && open.problems.map(({ code, message }) => [code, message]), [
      ["migration.confirm_loss", "This removes the field csat_agent of ticket (owner app), with everything in it."],
    ]);
    await finished(folder, [ticket([skip])], byExample, { confirm });
  }
});

test("rule 24: a version with one field less, one more and one with another setting", async (t) => {
  const gone: Step[] = [
    [[ticket([...ofCsat, rank])], { ...byExample, ...byNps }],
    [[ticket([])], {}],
  ];
  const mood: Field = { ...skip, ...csat("fld_cs_mod"), name: "csat_mood" };
  const folder = await appWith(t, ...gone);
  const planned = await plan(folder, [ticket([mood, { ...skip, default: true } as Field])], byExample);
  assert.ok(planned.ok && planned.migration !== undefined);
  assert.deepEqual(inShort(planned.migration), [
    ...["show csat fld_cs_agt", "show csat fld_cs_skp", "add csat fld_cs_mod"],
    ...["default csat fld_cs_skp", "remove csat fld_cs_agt LOSS"],
  ]);
  assert.deepEqual(planned.leftBehind, [{ collection: colTicket, plugin: "nps", fields: 1 }]);
  const asText: Field = { ...csat("fld_cs_skp"), name: "csat_skip", type: "text", required: false };
  assert.deepEqual(codesOf(await plan(folder, [ticket([agent, asText])], byExample)), ["migration.unsupported_change"]);
});

test("rule 25: the app removes the collection: the plan names each hidden field, and one yes covers them", async (t) => {
  const other = realCollection(app("col_team"), "team", []);
  const folder = await appWith(t, [[ticket(ofCsat), other], byExample], [[ticket([]), other], {}]);
  const planned = await plan(folder, [other], {});
  const { pointedAtBy: _, ...stored } = ticket([]);
  assert.deepEqual(planned.ok && planned.migration?.changes.map(({ change, from }) => [change, from]), [
    ["remove", { ...stored, hiddenFields: [agent, skip] }],
  ]);
  const open = await finishMigration(folder, { slug: "step" });
  assert.deepEqual(!open.ok && open.problems.map(({ message }) => message), [
    "This removes the collection ticket (owner app), with all its fields and records. " +
      'What disabled plugins left in it goes too: "csat_agent", "csat_skip".',
  ]);
  const last = await finished(folder, [other], {}, { confirm: [{ collection: colTicket, change: "remove" }] });
  assert.deepEqual([last.hiddenFields, last.packages], [undefined, {}]);
});

test("rule 30: hidden fields are counted for each plugin, and only where a plugin adds one", async (t) => {
  const folder = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([])], {}]);
  const added = await plan(folder, [ticket([rank])], byNps);
  assert.deepEqual(added.ok && added.leftBehind, [{ collection: colTicket, plugin: "csat", fields: 2 }]);
  const body: Field = { ...subject, ...app("fld_body"), name: "body" };
  const ofApp = await plan(folder, [ticket([], [], [subject, body])], {});
  assert.ok(ofApp.ok && !Object.hasOwn(ofApp, "leftBehind"));
});

test("RFC 18 rule 14: the column of a hidden field is taken, also in a later migration", async (t) => {
  const folder = await appWith(t, [[ticket(ofCsat)], byExample]);
  const csatSkip: Field = { ...subject, ...app("fld_mine"), name: "csatSkip" };
  const mine: Step = [[ticket([], [], [subject, csatSkip])], {}];
  assert.deepEqual(codesOf(await plan(folder, ...mine)), ["migration.name_in_use"]);
  await finished(folder, [ticket([])], {});
  assert.deepEqual(codesOf(await plan(folder, ...mine)), ["migration.name_in_use"]);
});

test("RFC 18 rule 22: hidden fields count in what a table can hold", async (t) => {
  const flag = (at: number): Field => ({
    ...{ ...app(`fld_n${at}`), name: `n${at}`, type: "boolean", required: false },
  });
  const own = Array.from({ length: 250 }, (_, at) => flag(at));
  const folder = await appWith(
    t,
    [[ticket([skip], [], own.slice(0, 249))], byExample],
    [[ticket([], [], own.slice(0, 249))], {}],
  );
  const full = await plan(folder, [ticket([], [], own)], {});
  assert.deepEqual(!full.ok && full.problems.map(({ code, message }) => [code, message]), [
    [
      "migration.too_large",
      "Until contracting, what this plan removes from ticket stands beside what it adds. Together these are 251 " +
        "fields, which weigh 6024. At most 250 are possible, and they can weigh at most 65000. " +
        "What a disabled plugin left counts too, and stays.",
    ],
  ]);
});

test("rule 21: the list is sorted by the IDs, and not by the names", async (t) => {
  const field = (id: string, name: string): Field => ({ ...skip, ...csat(id), name });
  const [first, second] = [field("fld_a", "csat_zone"), field("fld_b", "csat_area")];
  const team = (added: Field[]) => realCollection(app("col_a"), "zoo", added);
  const folder = await appWith(t, [[ticket([second, first]), team([rank])], { ...byExample, ...byNps }]);
  const { hiddenFields } = await finished(folder, [ticket([]), team([])], {});
  assert.deepEqual(hiddenFields, [...hiddenIn(app("col_a"), rank), ...hiddenIn(colTicket, first, second)]);
});

test("two plugins have a field with the same ID in one collection: each index has its own text", async (t) => {
  const ofNps: Field = { ...rank, id: "fld_cs_skp" };
  const byOther = [{ field: { owner: "nps", id: "fld_cs_skp" } }, { system: "createdAt" }] as const;
  const packages = { ...byExample, ...byNps };
  const folder = await appWith(t, [[ticket([skip, ofNps], [bySkip, [...byOther]])], packages]);
  assert.deepEqual(inShort(await finished(folder, [ticket([skip], [bySkip])], byExample)), [
    "remove app col_ticket nps.fld_cs_skp, createdAt",
    "hide nps fld_cs_skp",
  ]);
  assert.deepEqual(inShort(await finished(folder, [ticket([ofNps], [[...byOther]])], byNps)), [
    "show nps fld_cs_skp",
    "add app col_ticket nps.fld_cs_skp, createdAt",
    "remove app col_ticket csat.fld_cs_skp, createdAt",
    "hide csat fld_cs_skp",
  ]);
});

test("the index of a field that no plugin added keeps its text, and the migration its hash", async (t) => {
  const due: Field = { ...app("fld_due"), name: "due", type: "date", required: false, unique: false };
  const folder = await appWith(t, [[ticket([], [], [subject, due])], {}]);
  const byDue = [{ field: app("fld_due") }, { system: "createdAt" }] as const;
  const { changes, hash } = await finished(folder, [ticket([], [[...byDue]], [subject, due])], {});
  assert.deepEqual(inShort({ changes }), ["add app col_ticket fld_due, createdAt"]);
  // What a version before this text had an owner in it wrote.
  assert.equal(hash, "sha256:89e81a8043ce4fbfda5150b103344996a3d57ab281b70b05d2906040b6354c99");
});
