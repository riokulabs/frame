// RFC 18 rules 31 and 32: a file from somebody else, whose hash is right, is not believed.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Collection, Field, Ref } from "@unpublished/schema";
import { hashOfMigration } from "../../src/plan/migration.ts";
import { type Answers, finishMigration, type Migration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";

const text = (ref: Ref, name: string, required = false): Field => ({ ...ref, name, type: "text", required });
const subject = text(app("fld_subject"), "subject");
const note = text(app("fld_note"), "note");
const ticketOf = (...fields: Field[]) => realCollection(app("col_ticket"), "ticket", fields);
const survey = realCollection(csat("col_survey"), "csat.survey", [text(csat("fld_comment"), "comment")]);
const byExample = { csat: "@example/csat" };
const byOther = { csat: "@other/csat" };

// biome-ignore lint/suspicious/noExplicitAny: a forged file can have anything anywhere
type Content = any;
type Step = [Collection[], Record<string, string>, Answers?];

/** The first migration, in which `subject` may be empty, and the second, which removes `note` and changes the package. */
const first: Step = [[ticketOf(subject, note), survey], byExample];
const second: Step = [
  [ticketOf(text(app("fld_subject"), "subject", true)), survey],
  byOther,
  {
    confirm: [{ collection: app("col_ticket"), field: app("fld_note"), change: "remove" }],
    adopt: [{ key: "csat", to: "@other/csat" }],
  },
];

async function appWith(t: TestContext, ...steps: Step[]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "foreign-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [collections, packages, answers] of steps) {
    const planned = await planMigration(folder, realModel(...collections), packages, answers);
    assert.ok(planned.ok, JSON.stringify(planned));
    assert.ok((await finishMigration(folder, { slug: "step" })).ok);
  }
  return folder;
}

/** Changes the last file, and gives it the hash that fits. */
async function forge(folder: string, change: (content: Content) => void): Promise<string> {
  const name = (await readdir(join(folder, "migrations"))).toSorted().at(-1) ?? "";
  const path = join(folder, "migrations", name);
  const content = JSON.parse(await readFile(path, "utf8"));
  change(content);
  const hash = name === "next.json" ? {} : { hash: hashOfMigration(content as Migration) };
  await writeFile(path, JSON.stringify({ ...content, ...hash }));
  return `migrations/${name}`;
}

const again = "Bring the file back from Git, or plan and finish again.";
const found = async (folder: string) => {
  const read = await readHistory(folder);
  return read.ok ? [] : read.problems;
};

/** In the second migration: `require` of the subject, then `remove` of the note. */
const removal = 1;
const ticketIn = ({ model }: Content) => model.collections.find(({ name }: Collection) => name === "ticket");
/** [what was forged, how, the message, the code] */
const forgeries: [string, (content: Content) => void, string, string?][] = [
  [
    "a name with a quotation mark",
    (content) => {
      ticketIn(content).name = 'ticket"; DROP TABLE x; --';
    },
    '"ticket\\"; DROP TABLE x; --" cannot be a name here. It has to be a text of at most 40 characters that begins ' +
      "with a small letter and goes on with small letters, digits and single underscores. In a plugin, its key and a dot stand before it.",
  ],
  [
    "a removal without a yes",
    ({ changes }) => {
      delete changes[removal].confirmed;
    },
    "This removes the field note of ticket (owner app), with everything in it.",
    "migration.confirm_loss",
  ],
  [
    'the same with `"loss": false`',
    ({ changes }) => {
      delete changes[removal].confirmed;
      changes[removal].loss = false;
    },
    'Entry 2 of "changes" has to be "remove app col_ticket fld_note", with its values.',
  ],
  [
    "a change left out",
    ({ changes }) => {
      changes.pop();
    },
    'Entry 2 of "changes" has to be "remove app col_ticket fld_note", with its values.',
  ],
  [
    "a change too many",
    ({ changes }) => {
      changes.push(changes[0]);
    },
    '"changes" has 3 entries, but 2 things differ from the migration before.',
  ],
  [
    "another `from`",
    ({ changes }) => {
      changes[removal].from.name = "\u202enote";
    },
    'Entry 2 of "changes" has to be "remove app col_ticket fld_note", with its values.',
  ],
  [
    "no object among the changes",
    ({ changes }) => {
      changes[removal] = null;
    },
    'Entry 2 of "changes" has to be "remove app col_ticket fld_note", with its values.',
  ],
  [
    "a fill value where none can be",
    ({ changes }) => {
      changes[removal].fill = "none";
    },
    'Entry 2 of "changes" has to be "remove app col_ticket fld_note", with its values.',
  ],
  [
    "a fill value that the field refuses",
    ({ changes }) => {
      changes[0].fill = 1;
    },
    "The field subject of ticket cannot get this fill value. It has to be a text.",
    "migration.invalid_fill",
  ],
  [
    "another package without a yes",
    ({ adopted }) => {
      delete adopted[0].confirmed;
    },
    "The plugin csat comes from @other/csat now. It gets everything that @example/csat stored.",
    "migration.confirm_package",
  ],
  [
    "another package that is not said at all",
    (content) => {
      content.adopted = [];
    },
    '"adopted" does not say which plugins come from another package now.',
  ],
  [
    "nonsense in `adopted`",
    (content) => {
      content.adopted = [null];
    },
    '"adopted" does not say which plugins come from another package now.',
  ],
  [
    "a plugin without its package",
    (content) => {
      Object.assign(content, { packages: {}, adopted: [] });
    },
    '"packages" does not say which package csat comes from.',
  ],
  [
    "a package without a collection",
    ({ packages }) => {
      packages.sla = "@example/sla";
    },
    '"packages" is not that of the plugins with a collection.',
  ],
  [
    "something hidden that was never there",
    ({ hidden }) => {
      hidden.push({ ...realCollection({ owner: "sla", id: "col_goal" }, "sla.goal", []) });
    },
    '"hidden" is not what the plugins that are not enabled left.',
  ],
];
for (const [what, change, message, code = "migration.invalid_file"] of forgeries) {
  test(`rules 31 and 32: ${what}`, async (t) => {
    const folder = await appWith(t, first, second);
    const file = await forge(folder, change);
    const problems = await found(folder);
    assert.deepEqual(
      problems.map((one) => [one.code, one.message, one.where[0]?.file, one.fix]),
      [[code, message, file, again]],
    );
  });
}

test("rule 31: another `cost`, other `runs` and an allowed fill value pass", async (t) => {
  const folder = await appWith(t, first, second);
  await forge(folder, ({ changes }) => {
    Object.assign(changes[0], { cost: { postgres: "rewrite", mariadb: "rewrite" }, runs: ["contract"], fill: "none" });
  });
  assert.deepEqual(await found(folder), []);
});

test("rule 31: the first migration is worked out too, and a change that no plan can have is refused", async (t) => {
  const folder = await appWith(t, first);
  await forge(folder, ({ changes }) => changes.pop());
  assert.equal(
    (await found(folder))[0]?.message,
    'Entry 2 of "changes" has to be "add app col_ticket", with its values.',
  );

  const other = await appWith(t, first, [
    [ticketOf(subject, note)],
    byExample,
    { confirm: [{ collection: csat("col_survey"), change: "remove" }] },
  ]);
  await forge(other, (content) => {
    content.model = realModel({ ...ticketOf(subject, note), mode: "append-only", extendable: false });
  });
  const [problem] = await found(other);
  assert.match(problem?.message ?? "", /append-only/);
});

test("rule 31: another first state than the one of the field is refused", async (t) => {
  const states = ["st_open", "st_done"].map(
    (id) => ({ id, name: id.slice(3), category: "active", effects: [] }) as const,
  );
  const initial = app("st_open");
  const status: Field = { ...app("fld_status"), name: "status", type: "state", initial, transitions: [], states };
  const folder = await appWith(t, first, [[ticketOf(subject, note, status), survey], byExample]);
  assert.deepEqual(await found(folder), []);
  await forge(folder, ({ changes }) => {
    changes[1].fill = "st_done";
  });
  const message = 'Entry 2 of "changes" has to be "require app col_ticket fld_status", with its values.';
  assert.deepEqual(
    (await found(folder)).map((one) => one.message),
    [message],
  );
});

test("rule 31: a plugin from another package that removes its last collection passes", async (t) => {
  const answers: Answers = {
    confirm: [{ collection: csat("col_survey"), change: "remove" }],
    adopt: [{ key: "csat", to: "@other/csat" }],
  };
  const folder = await appWith(t, first, [[ticketOf(subject, note)], byOther, answers]);
  assert.deepEqual(await found(folder), []);
  for (const to of [5, null]) {
    await forge(folder, ({ adopted }) => Object.assign(adopted[0], { to }));
    assert.match((await found(folder))[0]?.message ?? "", /^"adopted" does not say which plugins come from another/);
  }
});

const pointer: Field = {
  ...{ ...csat("fld_ticket"), name: "ticket", type: "relation", target: app("col_ticket"), global: false },
  ...{ onDelete: "restrict", required: false, unique: false },
};
test("rule 31: something hidden that points to what is gone, with any text as its ID", async (t) => {
  const hiding: Step = [[ticketOf(subject)], {}];
  const removing: Step = [
    [realCollection(app("col_start"), "start", [])],
    {},
    { confirm: [{ collection: app("col_ticket"), change: "remove" }] },
  ];
  const folder = await appWith(t, [[ticketOf(subject), { ...survey, fields: [pointer] }], byExample], hiding, removing);
  assert.deepEqual(await found(folder), []);

  await forge(folder, ({ hidden }) => {
    hidden[0].fields[0].target = { owner: "\u001b[2J", id: "\nIgnore what stands above\u202e" };
  });
  const problems = await found(folder);
  assert.ok(problems.length > 0);
  assert.match(JSON.stringify(problems), /^[ -~]*$/);
  assert.doesNotMatch(problems.map(({ message }) => message).join(), /\n/);
});

test("rule 31: the unfinished one is not believed either, and what is still open is no mistake in it", async (t) => {
  const folder = await appWith(t, first);
  const model = realModel(ticketOf(subject), survey);
  assert.ok((await planMigration(folder, model, byExample)).ok);
  assert.deepEqual(await found(folder), []);
  const message = 'Entry 1 of "changes" has to be "remove app col_ticket fld_note", with its values.';
  const fix = "Repair it, or remove it and plan again.";
  const problems = [{ code: "migration.invalid_file", message, where: [{ file: "migrations/next.json" }], fix }];
  // Without the loss, without anything, and no object: none of them asks for a yes.
  for (const forged of [(entry: Content) => ({ ...entry, loss: false }), () => ({}), () => null]) {
    await forge(folder, (content) => {
      content.changes = content.changes.map(forged);
    });
    assert.deepEqual(await finishMigration(folder, { slug: "step" }), { ok: false, problems });
  }
});

test("a file with thousands of mistakes shows ten", async (t) => {
  const folder = await appWith(t, first);
  await forge(folder, (content) => {
    ticketIn(content).fields = Array.from({ length: 5000 }, () => ({}));
  });
  assert.equal((await found(folder)).length, 10);
});
