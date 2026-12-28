// RFC 28 rules 4 to 10: the steps for the tables of folded forms, as text. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { app, collection, csat } from "../fixtures/helpdesk-model.ts";
import {
  addColumn,
  addUnique,
  asText,
  change,
  check,
  code,
  due,
  findEmpty,
  findRepeated,
  having,
  loose,
  migrationOf,
  type State,
  setRequired,
  stepsFor,
  team,
  text9,
  ticket,
} from "../support/steps.ts";

const engines = ["postgres", "mariadb"] as const;
type Engine = (typeof engines)[number];
/** From another program: SHA-256 of `["fold1","ticket"]`. */
const folds = "sys_fold1_ticket_9d63f9365f";
const subject = change(code, { ...app("fld_subject"), name: "subject", max: 200 });
const string = { postgres: 'varchar(512) COLLATE "C"', mariadb: text9 };
const options = " ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin";
const inEngine = (engine: Engine, text: string) => (engine === "postgres" ? text.replaceAll("`", '"') : text);

const makeTable = (engine: Engine, ...texts: string[]) => [
  `create-table ${folds}`,
  inEngine(
    engine,
    `CREATE TABLE \`${folds}\` (\n  \`workspace_id\` uuid NOT NULL,\n  \`id\` uuid NOT NULL,\n` +
      texts.map((text) => `  \`${text}\` ${string[engine]},\n`).join("") +
      `  CONSTRAINT \`sys_pk_${folds}\` PRIMARY KEY (\`workspace_id\`, \`id\`)\n)${engine === "mariadb" ? options : ""}`,
  ),
];
const toRecord = (engine: Engine) => {
  const add = inEngine(
    engine,
    `ALTER TABLE \`${folds}\` ADD CONSTRAINT \`sys_fk_${folds}\` FOREIGN KEY (\`workspace_id\`, \`id\`) ` +
      "REFERENCES `ticket` (`workspace_id`, `id`) ON DELETE CASCADE",
  );
  return engine === "postgres"
    ? [
        `add-foreign-key sys_fk_${folds}`,
        ...[`${add} NOT VALID`, `ALTER TABLE "${folds}" VALIDATE CONSTRAINT "sys_fk_${folds}"`],
      ]
    : [`add-foreign-key sys_fk_${folds}`, "SET SESSION foreign_key_checks=0", `${add}, ALGORITHM=NOCOPY, LOCK=NONE`];
};
const onFolds = (engine: Engine, step: string, what: string) => [
  step,
  `${inEngine(engine, `ALTER TABLE \`${folds}\` ${what}`)}${engine === "mariadb" ? ", ALGORITHM=INSTANT" : ""}`,
];
const addText = (engine: Engine, name: string) =>
  onFolds(engine, `add-column ${folds}.${name}`, `ADD COLUMN \`${name}\` ${string[engine]}`);
const dropText = (engine: Engine, name: string) =>
  onFolds(engine, `drop-column ${folds}.${name}`, `DROP COLUMN \`${name}\``);
const dropColumn = (engine: Engine, name: string) => [
  `drop-column ticket.${name}`,
  `${inEngine(engine, `ALTER TABLE \`ticket\` DROP COLUMN \`${name}\``)}${engine === "mariadb" ? ", ALGORITHM=INSTANT" : ""}`,
];
const dropTable = (engine: Engine, name: string) => [`drop-table ${name}`, inEngine(engine, `DROP TABLE \`${name}\``)];
const each = <T>(make: (engine: Engine) => T) => ({ postgres: make("postgres"), mariadb: make("mariadb") });
const addTo = (engine: Engine, name: string) =>
  engine === "postgres" ? addColumn.postgres(name, string.postgres) : addColumn.mariadb(name, text9);

test("the first text of a collection: a table with its key, and a second one only a column", () => {
  check(
    having(),
    having(code),
    each((engine) => ({ expand: [makeTable(engine, "code"), addTo(engine, "code"), toRecord(engine)] })),
  );
  check(
    having(code),
    having(code, subject),
    each((engine) => ({ expand: [addTo(engine, "subject"), addText(engine, "subject")] })),
  );
});

test("RFC 28 rule 10: no step sets, changes or drops the default of a text, in neither table", () => {
  const settled = (value?: string) => change(code, value === undefined ? {} : { default: value });
  check(
    having(subject),
    having(subject, settled("none")),
    each((engine) => ({ expand: [addTo(engine, "code"), addText(engine, "code")] })),
  );
  for (const [from, to] of [
    ["a", "b"],
    ["a", undefined],
    [undefined, "b"],
  ] as const) {
    check(having(settled(from)), having(settled(to)), { postgres: {}, mariadb: {} });
  }
});

test("a new collection has both tables, and a renamed text has no step", () => {
  const steps = (engine: Engine, before: State, after: State) => {
    const { expand, contract } = stepsFor(engine, before, migrationOf(before, after));
    return [...expand, ...contract].map(({ name }) => name.replace(/(sys_fk_\w+)_[0-9a-f]{10}$/, "$1"));
  };
  for (const engine of engines) {
    assert.deepEqual(steps(engine, { model: [team] }, having(code)), [
      ...["create-table ticket", `create-table ${folds}`, `add-foreign-key sys_fk_${folds}`],
    ]);
  }
  check(having(code), having(change(code, { name: "reference" })), { postgres: {}, mariadb: {} });
});

test("S-027.3 a removed text takes its folded column with it, and the table stays, or another text would have none", () => {
  check(
    having(code, subject),
    having(subject),
    each((engine) => ({ contract: [["forget ticket.code"], dropColumn(engine, "code"), dropText(engine, "code")] })),
  );
  check(
    having(code),
    having(),
    each((engine) => ({ contract: [["forget ticket.code"], dropColumn(engine, "code"), dropText(engine, "code")] })),
  );
  // Whether contracted in between or not, another one is only a column more. Without records of the collection, nothing is left.
  const lost = [migrationOf({ model: [team] }, having(code))];
  for (const engine of engines) {
    const again = stepsFor(engine, having(), migrationOf(having(), having(subject)), lost);
    assert.deepEqual(
      [again.expand.map(asText), again.contract],
      [[addTo(engine, "subject"), addText(engine, "subject")], []],
    );
    const gone = stepsFor(engine, having(), migrationOf(having(), { model: [team] }), lost);
    const tables = [...gone.expand, ...gone.contract]
      .map(({ name }) => name)
      .filter((name) => name.startsWith("drop-table "));
    assert.deepEqual(tables.toSorted(), [`drop-table ${folds}`, "drop-table ticket"]);
  }
  // One is renamed at the same time: the column with its first name stays.
  const title = change(subject, { name: "title" });
  const past = [migrationOf({ model: [team] }, having(code, subject))];
  for (const engine of engines) {
    const { expand, contract } = stepsFor(
      engine,
      having(code, subject),
      migrationOf(having(code, subject), having(title)),
      past,
    );
    assert.deepEqual(
      [expand, contract.map(asText)],
      [[], [["forget ticket.code"], dropColumn(engine, "code"), dropText(engine, "code")]],
    );
  }
});

test("a removed collection: both tables, and that of the folded forms first", () => {
  check(
    having(code),
    { model: [team] },
    each((engine) => ({ contract: [["forget ticket"], dropTable(engine, folds), dropTable(engine, "ticket")] })),
  );
  for (const engine of engines) {
    const { contract } = stepsFor(engine, having(code), migrationOf(having(code), { model: [team] }));
    const removals = contract.flatMap((step) => ("removal" in step ? [step.removal] : []));
    assert.deepEqual(
      removals.map((one) => [one?.change, one?.collection, one?.field]),
      [
        ["remove", app("col_ticket"), undefined],
        ["remove", app("col_ticket"), undefined],
      ],
    );
  }
});

test("a text becomes required and unique: only the table of the records is filled, counted and changed", () => {
  const fill = ["fill ticket.code", "none"];
  check(
    having(code),
    having(change(code, { required: true })),
    {
      postgres: { expand: [fill], contract: [fill, findEmpty.postgres("code"), setRequired.postgres("code")] },
      mariadb: {
        expand: [fill],
        contract: [fill, findEmpty.mariadb("code"), setRequired.mariadb("code", `${text9} NOT NULL`)],
      },
    },
    "none",
  );
  check(having(code), having(change(code, { unique: true })), {
    postgres: { contract: [findRepeated.postgres("code"), addUnique.postgres("code")] },
    mariadb: { contract: [findRepeated.mariadb("code"), addUnique.mariadb("code")] },
  });
});

test("RFC 28 rule 8: an index that begins with a text brings one on its folded form at once", () => {
  const before = { model: [team, ticket([code, due])] };
  const after = { model: [team, ticket([code, due], [[{ field: app("fld_code") }, { field: app("fld_due") }]])] };
  const onRecords = "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `code`, `due_at`, `id`)";
  const onForms = `CREATE INDEX \`sys_ix_${folds}\` ON \`${folds}\` (\`workspace_id\`, \`code\`, \`id\`)`;
  const way = " ALGORITHM=NOCOPY LOCK=NONE";
  const written = (text: string) =>
    text
      .replaceAll("`", '"')
      .replace("INDEX", "INDEX CONCURRENTLY")
      .replace(/"(code|due_at)"/g, '"$1" NULLS FIRST');
  check(before, after, {
    postgres: {
      expand: [
        ["add-index sys_ix_ticket", written(onRecords)],
        [`add-index sys_ix_${folds}`, written(onForms)],
      ],
    },
    mariadb: {
      expand: [
        ["add-index sys_ix_ticket", onRecords + way],
        [`add-index sys_ix_${folds}`, onForms + way],
      ],
    },
  });
});

test("a plugin is disabled and enabled again: its folded forms keep their key to the record", () => {
  const survey: Collection = collection(csat("col_survey"), "csat.survey", [
    { ...csat("fld_comment"), name: "comment", type: "string", max: 9, ...loose } satisfies Field,
  ]);
  const on: State = { model: [team, survey] };
  const off: State = { model: [team], hidden: [survey] };
  check(on, off, { postgres: {}, mariadb: {} });
  check(off, on, { postgres: {}, mariadb: {} });
  for (const engine of engines) {
    const { contract } = stepsFor(engine, off, migrationOf(off, { model: [team] }));
    assert.deepEqual(contract.map(asText), [
      ["forget csat__survey"],
      dropTable(engine, "sys_fold1_csat__survey_5bd65e1db9"),
      dropTable(engine, "csat__survey"),
    ]);
  }
});
