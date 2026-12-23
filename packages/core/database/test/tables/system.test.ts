import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatements, type Engine, keyOf, type Table, tablesOf } from "@unpublished/database";
import { model, modelOf } from "../fixtures/helpdesk-model.ts";

const tablesIn = (engine: Engine, of = model): readonly Table[] => {
  const built = tablesOf(engine, of);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
};
const names = [
  ...["sys_record", "sys_counter", "sys_commit", "sys_change", "sys_change_values", "sys_change_large", "sys_made"],
  ...["sys_outbox", "sys_request_key", "sys_trash", "sys_trash_link"],
  ...["sys_member_role", "sys_access"],
];

/** As RFC 23, RFC 24, RFC 25 and RFC 38 print them, for PostgreSQL. The hashes are those of RFC 17 rule 19, worked out apart from this code. */
const tables = `CREATE TABLE "sys_record" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "state" varchar(16) COLLATE "C" NOT NULL,
  "leads_to" uuid,
  "marks" jsonb,
  CONSTRAINT "PK sys_record" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_counter" (
  "workspace_id" uuid NOT NULL,
  "field" varchar(300) COLLATE "C" NOT NULL,
  "last" bigint NOT NULL,
  CONSTRAINT "PK sys_counter" PRIMARY KEY ("workspace_id", "field")
)
CREATE TABLE "sys_commit" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "action" varchar(190) COLLATE "C" NOT NULL,
  "cause" varchar(16) COLLATE "C" NOT NULL,
  "member" uuid,
  "parts" jsonb NOT NULL,
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_commit" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_change" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "version" bigint NOT NULL,
  "commit" uuid NOT NULL,
  "part" bigint NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "kind" varchar(16) COLLATE "C" NOT NULL,
  "fields" jsonb NOT NULL,
  CONSTRAINT "PK sys_change" PRIMARY KEY ("workspace_id", "record", "version")
)
CREATE TABLE "sys_change_values" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "version" bigint NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "values" jsonb NOT NULL,
  CONSTRAINT "PK sys_change_values" PRIMARY KEY ("workspace_id", "record", "version")
)
CREATE TABLE "sys_change_large" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "field" varchar(190) COLLATE "C" NOT NULL,
  "digest" varchar(71) COLLATE "C" NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "value" jsonb NOT NULL,
  CONSTRAINT "PK sys_change_large" PRIMARY KEY ("workspace_id", "record", "field", "digest")
)
CREATE TABLE "sys_made" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "caller" varchar(190) COLLATE "C" NOT NULL,
  "hash" varchar(71) COLLATE "C" NOT NULL,
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_made" PRIMARY KEY ("workspace_id", "record")
)
CREATE TABLE "sys_outbox" (
  "workspace_id" uuid NOT NULL,
  "commit" uuid NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "events" jsonb NOT NULL,
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_outbox" PRIMARY KEY ("workspace_id", "commit")
)
CREATE TABLE "sys_request_key" (
  "workspace_id" uuid NOT NULL,
  "caller" varchar(190) COLLATE "C" NOT NULL,
  "action" varchar(190) COLLATE "C" NOT NULL,
  "key" varchar(190) COLLATE "C" NOT NULL,
  "input_hash" varchar(71) COLLATE "C" NOT NULL,
  "answer" jsonb,
  "form" bigint NOT NULL,
  "saved_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_request_key" PRIMARY KEY ("workspace_id", "caller", "action", "key")
)
CREATE TABLE "sys_trash" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "deletion" uuid NOT NULL,
  "along_with" uuid,
  "at" timestamptz(3) NOT NULL,
  "version" bigint NOT NULL,
  "values" jsonb NOT NULL,
  "columns" jsonb,
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_trash" PRIMARY KEY ("workspace_id", "record")
)
CREATE TABLE "sys_trash_link" (
  "workspace_id" uuid NOT NULL,
  "deletion" uuid NOT NULL,
  "target" uuid NOT NULL,
  "record" uuid NOT NULL,
  "field" varchar(190) COLLATE "C" NOT NULL,
  "version" bigint NOT NULL,
  CONSTRAINT "PK sys_trash_link" PRIMARY KEY ("workspace_id", "deletion", "target", "record", "field")
)
CREATE TABLE "sys_member_role" (
  "workspace_id" uuid NOT NULL,
  "member_id" uuid NOT NULL,
  "role" varchar(40) COLLATE "C" NOT NULL,
  "given_by" uuid,
  "given_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_member_role" PRIMARY KEY ("workspace_id", "member_id", "role")
)
CREATE TABLE "sys_access" (
  "workspace_id" uuid NOT NULL,
  "version" bigint NOT NULL,
  CONSTRAINT "PK sys_access" PRIMARY KEY ("workspace_id")
)
CREATE INDEX "IX sys_record" ON "sys_record" ("workspace_id", "leads_to" NULLS FIRST, "id")
CREATE INDEX "IX sys_change" ON "sys_change" ("workspace_id", "commit", "record")
CREATE INDEX "IX sys_change_values" ON "sys_change_values" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_change_large" ON "sys_change_large" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_made" ON "sys_made" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_request_key" ON "sys_request_key" ("workspace_id", "saved_at")
CREATE INDEX "IX sys_trash by deletion" ON "sys_trash" ("workspace_id", "deletion", "record")
CREATE INDEX "IX sys_trash by at" ON "sys_trash" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_trash_link" ON "sys_trash_link" ("workspace_id", "field", "record")
CREATE INDEX "IX sys_member_role" ON "sys_member_role" ("workspace_id", "role")
ALTER TABLE "sys_member_role" ADD CONSTRAINT "FK sys_member_role" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "sys_member" ("workspace_id", "id") ON DELETE RESTRICT`;
const hashes: Record<string, string> = {
  "PK sys_record": "c14c4921bb",
  "PK sys_counter": "aefe75fbfa",
  "PK sys_commit": "198a8011b2",
  "PK sys_change": "398828494d",
  "PK sys_change_values": "4b9a95eb66",
  "PK sys_change_large": "1281c6fd9f",
  "PK sys_made": "34e395ad1e",
  "PK sys_outbox": "bee6081f16",
  "PK sys_request_key": "73496d6e66",
  "IX sys_record": "4e783cb837",
  "IX sys_change": "412d2eb238",
  "IX sys_change_values": "1050514768",
  "IX sys_change_large": "7236b08780",
  "IX sys_made": "a9eee1a0e3",
  "IX sys_request_key": "ed01d32da5",
  "PK sys_trash": "66bf1fe713",
  "PK sys_trash_link": "8cdd70d108",
  "IX sys_trash by deletion": "1bbd52650c",
  "IX sys_trash by at": "74327e3d59",
  "IX sys_trash_link": "85ca698cd7",
  "PK sys_member_role": "f51109e406",
  "PK sys_access": "ae27e57457",
  "IX sys_member_role": "8d2da4bf5c",
  "FK sys_member_role": "95a91787c5",
};
const expected = tables.replace(/"([PIF][KX]) (\w+)( by \w+)?"/g, (whole: string, kind: string, table: string) => {
  return `"sys_${kind.toLowerCase()}_${table}_${hashes[whole.slice(1, -1)]}"`;
});

test("RFC 23 to 25 and 38: the thirteen tables on PostgreSQL, with the names of their keys and indexes", () => {
  assert.equal(createStatements("postgres", tablesIn("postgres", modelOf()).slice(1)).join("\n"), expected);
});

test("RFC 23 to 25 and 38, RFC 17 rules 6, 7 and 26: the thirteen tables on MariaDB", () => {
  const options = " ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin";
  const onMariadb = expected
    .replaceAll('COLLATE "C"', "COLLATE utf8mb4_nopad_bin")
    .replaceAll("timestamptz(3)", "datetime(3)")
    .replaceAll("jsonb", "json")
    .replaceAll(" NULLS FIRST", "")
    .replaceAll("\n)", `\n)${options}`)
    .replaceAll('"', "`");
  assert.equal(createStatements("mariadb", tablesIn("mariadb", modelOf()).slice(1)).join("\n"), onMariadb);
});

test("RFC 24 and 38: they stand after sys_member, once for all collections", () => {
  assert.deepEqual(
    tablesIn("postgres").map(({ name }) => name),
    ["csat__survey", "customer", "team", "ticket", "sys_member", ...names],
  );
});

test("each key and each index of every table begins with the workspace", () => {
  for (const { name, columns, keys } of tablesIn("postgres")) {
    assert.deepEqual([columns[0]?.name, columns[0]?.required], ["workspace_id", true], name);
    assert.deepEqual(
      keys.filter((key) => key.columns[0] !== "workspace_id").map((key) => key.name),
      [],
    );
    assert.equal(keys.filter(({ kind }) => kind === "pk").length, 1, name);
  }
});

test("RFC 24 rule 42: they are no collections, so no name in the model leads to one", () => {
  const inModel = [...model.collections, ...model.core].map(({ owner, id }) => `${owner} ${id}`);
  const own = tablesIn("postgres").filter(({ name }) => names.includes(name));
  assert.deepEqual(
    own.map(({ collection }) => collection),
    names.map((id) => ({ owner: "core", id })),
  );
  assert.deepEqual(
    own.filter(({ collection: { owner, id } }) => inModel.includes(`${owner} ${id}`)),
    [],
  );
  // The columns name no field, so an error about a key never names one.
  assert.deepEqual(keyOf(own)("PRIMARY", "sys_record"), {
    collection: { owner: "core", id: "sys_record" },
    fields: [],
  });
});
