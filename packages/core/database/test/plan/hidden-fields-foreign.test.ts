// RFC 49 rule 26: another package with the key of a plugin, and files with hidden fields that somebody changed by hand.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { hashOfMigration } from "../../src/plan/migration.ts";
import { finishMigration, type Migration, readHistory } from "../../src/plan/plan.ts";
import { csat } from "../fixtures/helpdesk-model.ts";
import {
  agent,
  appWith,
  byExample,
  colTicket,
  finished,
  hiddenIn,
  ofCsat,
  plan,
  skip,
  ticket,
} from "../support/hidden-fields.ts";

test("rule 26: another package with the key gets the values only after a yes, enabled and hidden", async (t) => {
  const byOther = { csat: "@other/csat" };
  const enabled = await appWith(t, [[ticket(ofCsat)], byExample]);
  const hidden = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([])], {}]);
  for (const folder of [enabled, hidden]) {
    const planned = await plan(folder, [ticket(ofCsat)], byOther);
    assert.deepEqual(planned.ok && planned.migration?.adopted, [
      { key: "csat", from: "@example/csat", to: "@other/csat" },
    ]);
    const open = await finishMigration(folder, { slug: "step" });
    assert.deepEqual(!open.ok && open.problems.map(({ code }) => code), ["migration.confirm_package"]);
    const adopt = [{ key: "csat", to: "@other/csat" }];
    assert.deepEqual((await finished(folder, [ticket(ofCsat)], byOther, { adopt })).packages, byOther);
  }
});

// biome-ignore lint/suspicious/noExplicitAny: a forged file can have anything anywhere
type Content = any;
/** Changes the last file, gives it the hash that fits, and says what reading it finds. */
async function forged(folder: string, change: (content: Content) => void): Promise<string[][]> {
  const name = (await readdir(join(folder, "migrations"))).toSorted().at(-1) ?? "";
  const path = join(folder, "migrations", name);
  const content = JSON.parse(await readFile(path, "utf8"));
  change(content);
  await writeFile(path, JSON.stringify({ ...content, hash: hashOfMigration(content as Migration) }));
  const read = await readHistory(folder);
  return read.ok ? [] : read.problems.map(({ code, message }) => [code, message]);
}

const notLeft = '"hiddenFields" is not what the plugins that are not enabled left.';
const mood: Field = { ...skip, ...csat("fld_cs_mod"), name: "csat_mood" };
const forgeries: [what: string, change: (content: Content) => void, message: string][] = [
  ["one left out", ({ hiddenFields }) => hiddenFields.pop(), notLeft],
  ["one more", ({ hiddenFields }) => hiddenFields.push({ collection: colTicket, field: mood }), notLeft],
  ["another order", ({ hiddenFields }) => hiddenFields.reverse(), notLeft],
  ["another setting", ({ hiddenFields }) => Object.assign(hiddenFields[1].field, { default: true }), notLeft],
  [
    "all left out",
    (content) => {
      delete content.hiddenFields;
      content.packages = {};
    },
    'Entry 1 of "changes" has to be "remove app col_ticket fld_cs_agt", with its values.',
  ],
  [
    "an owner that did not write it",
    ({ hiddenFields }) => Object.assign(hiddenFields[1].field, { owner: "nps" }),
    '"csat_skip" cannot be a field that "nps" added: such a name begins with "nps_".',
  ],
  [
    "one of another plugin",
    ({ hiddenFields }) => Object.assign(hiddenFields[1].field, { owner: "nps", name: "nps_skip" }),
    notLeft,
  ],
  [
    "one that no plugin may add",
    ({ hiddenFields }) => Object.assign(hiddenFields[1].field, { required: true }),
    "A field that a plugin adds cannot be required: without the plugin, nobody could save a record.",
  ],
  ["no list", (content) => Object.assign(content, { hiddenFields: {} }), '"hiddenFields" has to be a list.'],
  [
    "another package",
    ({ packages }) => Object.assign(packages, { csat: "@other/csat" }),
    '"packages" is not that of the plugins with a collection.',
  ],
];
for (const [what, change, message] of forgeries) {
  test(`rule 26: a hidden field changed by hand is refused: ${what}`, async (t) => {
    const folder = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([])], {}]);
    assert.deepEqual((await forged(folder, change))[0], ["migration.invalid_file", message]);
  });
}

test("rule 22: nobody hides one field of a plugin that is enabled, instead of a loss", async (t) => {
  const confirm = [{ collection: colTicket, field: csat("fld_cs_agt"), change: "remove" as const }];
  const folder = await appWith(t, [[ticket(ofCsat)], byExample], [[ticket([skip])], byExample, { confirm }]);
  const found = await forged(folder, (content) => {
    content.changes = [{ ...content.changes[0], change: "hide", loss: false }];
    delete content.changes[0].from;
    content.hiddenFields = hiddenIn(colTicket, agent);
  });
  assert.deepEqual(found, [
    [
      "migration.invalid_file",
      'The plugin csat has something in "model" and something hidden. It is either enabled or not.',
    ],
  ]);
});

test("rule 21: an empty list is refused: the key is absent then, so older files keep their hash", async (t) => {
  const folder = await appWith(t, [[ticket([])], {}]);
  const found = await forged(folder, (content) => Object.assign(content, { hiddenFields: [] }));
  assert.deepEqual(found, [["migration.invalid_file", notLeft]]);
});
