// RFC 28 rules 4 to 10: the table with the folded forms of a collection, as text. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatements, type Engine, tablesOf } from "@unpublished/database";
import type { Collection, Field } from "@unpublished/schema";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";

const free = { required: false, unique: false } as const;
const text = (name: string, more: object = {}) =>
  ({ ...app(`fld_${name}`), name, type: "string", max: 9, ...free, ...more }) as Field;
const count: Field = { ...app("fld_count"), name: "count", type: "integer", ...free };

const tablesIn = (engine: Engine, of: Collection) => {
  const built = tablesOf(engine, modelOf(of));
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
};
const foldsIn = (engine: Engine, of: Collection) =>
  tablesIn(engine, of).filter(({ collection: { owner }, folds }) => owner !== "core" && folds !== undefined);
/** The hash of a key is tested where the names are made. */
const written = (engine: Engine, of: Collection) =>
  createStatements(engine, foldsIn(engine, of)).map((one) =>
    one.replace(/(sys_(?:pk|ix|fk)_\w+)_[0-9a-f]{10}\b/g, "$1"),
  );

/** From another program: SHA-256 of `["fold1","note"]`. */
const name = "sys_fold1_note_c0bb109dff";
const expected = (texts: readonly string[], ...indexes: string[]): Record<Engine, string[]> => ({
  postgres: [
    `CREATE TABLE "${name}" (\n  "workspace_id" uuid NOT NULL,\n  "id" uuid NOT NULL,\n` +
      texts.map((one) => `  "${one}" varchar(512) COLLATE "C",\n`).join("") +
      `  CONSTRAINT "sys_pk_${name}" PRIMARY KEY ("workspace_id", "id")\n)`,
    ...indexes.map((one) => `CREATE INDEX "sys_ix_${name}" ON "${name}" ("workspace_id", "${one}" NULLS FIRST, "id")`),
    `ALTER TABLE "${name}" ADD CONSTRAINT "sys_fk_${name}" FOREIGN KEY ("workspace_id", "id") ` +
      `REFERENCES "note" ("workspace_id", "id") ON DELETE CASCADE`,
  ],
  mariadb: [
    `CREATE TABLE \`${name}\` (\n  \`workspace_id\` uuid NOT NULL,\n  \`id\` uuid NOT NULL,\n` +
      texts.map((one) => `  \`${one}\` varchar(512) COLLATE utf8mb4_nopad_bin,\n`).join("") +
      `  CONSTRAINT \`sys_pk_${name}\` PRIMARY KEY (\`workspace_id\`, \`id\`)\n) ` +
      "ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin",
    ...indexes.map((one) => `CREATE INDEX \`sys_ix_${name}\` ON \`${name}\` (\`workspace_id\`, \`${one}\`, \`id\`)`),
    `ALTER TABLE \`${name}\` ADD CONSTRAINT \`sys_fk_${name}\` FOREIGN KEY (\`workspace_id\`, \`id\`) ` +
      "REFERENCES `note` (`workspace_id`, `id`) ON DELETE CASCADE",
  ],
});
const check = (of: Collection, statements: Record<Engine, string[]>) => {
  for (const engine of ["postgres", "mariadb"] as const) {
    assert.deepEqual(written(engine, of), statements[engine], engine);
  }
};
const note = (fields: readonly Field[], more: Partial<Collection> = {}) =>
  collection(app("col_note"), "note", [...fields], more);

test("rules 4 to 6 and 10: a text may be empty, is not unique and has no default, whatever its field says", () => {
  check(note([count, { ...app("fld_body"), name: "body", type: "text", required: false }]), {
    postgres: [],
    mariadb: [],
  });
  check(note([count, text("firstName", { required: true, unique: true, default: "Ann" })]), expected(["first_name"]));
});

test("rule 4: 31 texts, which are the most that a collection takes", () => {
  const names = Array.from({ length: 31 }, (_, index) => `t${index}`);
  check(note(names.map((one) => text(one))), expected(names));
});

test("rule 8: an index for the title and for each text that begins an index, and none twice", () => {
  const part = (id: string) => ({ field: app(`fld_${id}`) });
  const indexes = [
    [part("b"), part("count")],
    [part("b")],
    [part("b"), part("a")],
    [part("count"), part("c")],
    [{ system: "updatedAt" as const }, part("c")],
  ];
  check(
    note([text("a"), text("b"), text("c"), count], { title: app("fld_a"), indexes }),
    expected(["a", "b", "c"], "a", "b"),
  );
  // The title is no text, so no index is for it.
  check(note([text("a"), count], { title: app("fld_count") }), expected(["a"]));
});

test("rule 5: two long names that begin alike have two tables, and each name fits", () => {
  const long = "a".repeat(40);
  const made = [long, `${long}b`, `${long}${"c".repeat(23)}`].flatMap((one) =>
    foldsIn("postgres", collection(app("col_note"), one, [text("a")])),
  );
  assert.equal(new Set(made.map((one) => one.name)).size, 3);
  for (const one of made) {
    assert.match(one.name, /^sys_fold1_a{40}_[0-9a-f]{10}$/);
    assert.deepEqual([one.folds, one.collection], [1, app("col_note")]);
    assert.ok(one.keys.every((key) => key.name.length <= 63));
  }
});

test("the table of the records stays the first one of its collection, with all its own indexes", () => {
  const plain = Array.from(
    { length: 62 },
    (_, index): Field => ({ ...count, ...app(`fld_n${index}`), name: `n${index}` }),
  );
  const indexes = [...plain, text("a")].map(({ owner, id }) => [{ field: { owner, id } }]);
  const [first, second] = tablesIn("mariadb", note([...plain, text("a")], { indexes }));
  assert.deepEqual([first?.name, first?.keys.filter(({ kind }) => kind === "ix").length], ["note", 63]);
  assert.deepEqual([second?.name, second?.keys.map(({ kind }) => kind)], [name, ["pk", "ix", "fk"]]);
});
