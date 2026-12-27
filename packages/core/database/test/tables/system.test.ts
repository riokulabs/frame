import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatements, type Engine, keyOf, type Table, tablesOf } from "@unpublished/database";
import { type Collection, checkModel, type Field } from "@unpublished/schema";
import { app, model, modelOf } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";

const refusalsOf = (collection: Collection) => {
  const outcome = checkModel(realModel(collection), []);
  return outcome.ok ? [] : outcome.problems.map(({ code }) => code);
};

const tablesIn = (engine: Engine, of = model): readonly Table[] => {
  const built = tablesOf(engine, of);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
};
const names = [
  ...[
    "sys_record",
    "sys_taken",
    "sys_counter",
    "sys_commit",
    "sys_change",
    "sys_change_values",
    "sys_change_large",
    "sys_emptied",
    "sys_made",
  ],
  ...["sys_request_key", "sys_trash", "sys_trash_link"],
  ...["sys_member_role", "sys_access", "sys_token", "sys_token_secret"],
];
const jobs = ["sys_job", "sys_job_name", "sys_job_count", "sys_schedule", "sys_plan", "sys_plan_now"];
/** The hash is from another program: SHA-256 of `["fold1","sys_member"]`. */
const ofMembers = ["sys_member", "sys_fold1_sys_member_6609a5c022"];
const workspaces = ["sys_directory", "sys_directory_home", "sys_token_key", "sys_workspace"];
const accounts = ["sys_user", "sys_user_password", "sys_sign_in", "sys_link", "sys_try"];

/** As RFC 23, RFC 24, RFC 25, RFC 35, RFC 38, RFC 39, RFC 43, RFC 45 and RFC 52 print them, for PostgreSQL. The hashes are those of RFC 17 rule 19, worked out apart from this code. */
const tables = `CREATE TABLE "sys_record" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "state" varchar(16) COLLATE "C" NOT NULL,
  "turn" bigint NOT NULL DEFAULT 0,
  "leads_to" uuid,
  "marks" jsonb,
  "ended_at" timestamptz(3),
  CONSTRAINT "PK sys_record" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_taken" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "entry" varchar(190) COLLATE "C" NOT NULL,
  "thing" uuid NOT NULL,
  "counts_with" varchar(190) COLLATE "C" NOT NULL,
  "value" varchar(512) COLLATE "C",
  "amount" bigint NOT NULL,
  "starts_at" timestamptz(3),
  "ends_at" timestamptz(3),
  CONSTRAINT "PK sys_taken" PRIMARY KEY ("workspace_id", "record", "entry")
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
  "events" jsonb NOT NULL,
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_commit" PRIMARY KEY ("workspace_id", "id", "at")
) PARTITION BY RANGE ("at")
CREATE TABLE "sys_commit_rest" PARTITION OF "sys_commit" DEFAULT
CREATE TABLE "sys_change" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "version" bigint NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "commit" uuid NOT NULL,
  "part" bigint NOT NULL,
  "collection" varchar(190) COLLATE "C" NOT NULL,
  "kind" varchar(16) COLLATE "C" NOT NULL,
  "fields" jsonb NOT NULL,
  CONSTRAINT "PK sys_change" PRIMARY KEY ("workspace_id", "record", "version", "at")
) PARTITION BY RANGE ("at")
CREATE TABLE "sys_change_rest" PARTITION OF "sys_change" DEFAULT
CREATE TABLE "sys_change_values" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "version" bigint NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "values" jsonb NOT NULL,
  CONSTRAINT "PK sys_change_values" PRIMARY KEY ("workspace_id", "record", "version", "at")
) PARTITION BY RANGE ("at")
CREATE TABLE "sys_change_values_rest" PARTITION OF "sys_change_values" DEFAULT
CREATE TABLE "sys_change_large" (
  "workspace_id" uuid NOT NULL,
  "record" uuid NOT NULL,
  "field" varchar(190) COLLATE "C" NOT NULL,
  "digest" varchar(71) COLLATE "C" NOT NULL,
  "month" date NOT NULL,
  "value" jsonb NOT NULL,
  CONSTRAINT "PK sys_change_large" PRIMARY KEY ("workspace_id", "record", "field", "digest", "month")
) PARTITION BY RANGE ("month")
CREATE TABLE "sys_change_large_rest" PARTITION OF "sys_change_large" DEFAULT
CREATE TABLE "sys_emptied" (
  "split" varchar(190) COLLATE "C" NOT NULL,
  "month" date NOT NULL,
  "at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_emptied" PRIMARY KEY ("split")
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
  "form" smallint NOT NULL,
  CONSTRAINT "PK sys_access" PRIMARY KEY ("workspace_id")
)
CREATE TABLE "sys_token" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "version" bigint NOT NULL,
  "member_id" uuid NOT NULL,
  "name" varchar(80) COLLATE "C" NOT NULL,
  "scope" varchar(20) COLLATE "C" NOT NULL,
  "days" integer NOT NULL,
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3) NOT NULL,
  "stopped_at" timestamptz(3),
  "stopped_by" uuid,
  CONSTRAINT "PK sys_token" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_token_secret" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "token_id" uuid NOT NULL,
  "hash" varchar(71) COLLATE "C" NOT NULL,
  "first" varchar(12) COLLATE "C" NOT NULL,
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3),
  "used_at" timestamptz(3),
  CONSTRAINT "PK sys_token_secret" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_user" (
  "id" uuid NOT NULL,
  "realm" varchar(40) COLLATE "C" NOT NULL,
  "address" varchar(254) COLLATE "C" NOT NULL,
  "made_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_user" PRIMARY KEY ("id"),
  CONSTRAINT "UQ sys_user" UNIQUE ("realm", "address")
)
CREATE TABLE "sys_user_password" (
  "user_id" uuid NOT NULL,
  "hash" varchar(500) COLLATE "C" NOT NULL,
  CONSTRAINT "PK sys_user_password" PRIMARY KEY ("user_id")
)
CREATE TABLE "sys_sign_in" (
  "hash" varchar(71) COLLATE "C" NOT NULL,
  "user_id" uuid NOT NULL,
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_sign_in" PRIMARY KEY ("hash")
)
CREATE TABLE "sys_link" (
  "realm" varchar(40) COLLATE "C" NOT NULL,
  "kind" varchar(20) COLLATE "C" NOT NULL,
  "address" varchar(254) COLLATE "C" NOT NULL,
  "hash" varchar(71) COLLATE "C" NOT NULL,
  "ends_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_link" PRIMARY KEY ("realm", "kind", "address"),
  CONSTRAINT "UQ sys_link" UNIQUE ("hash")
)
CREATE TABLE "sys_try" (
  "id" uuid NOT NULL,
  "about" varchar(43) COLLATE "C" NOT NULL,
  "ends_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_try" PRIMARY KEY ("id")
)
CREATE TABLE "sys_job" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "name" varchar(190) COLLATE "C" NOT NULL,
  "state" varchar(16) COLLATE "C" NOT NULL,
  "at" timestamptz(3) NOT NULL,
  "first_due" timestamptz(3) NOT NULL,
  "input" jsonb NOT NULL,
  "asker" jsonb NOT NULL,
  "secret" uuid,
  "request" varchar(32) COLLATE "C" NOT NULL,
  "chain" jsonb,
  "up_to" bigint,
  "token" uuid,
  "try" bigint NOT NULL,
  "lost" bigint NOT NULL,
  "code" varchar(190) COLLATE "C",
  "reason" varchar(200) COLLATE "C",
  "form" bigint NOT NULL,
  CONSTRAINT "PK sys_job" PRIMARY KEY ("workspace_id", "id")
)
CREATE TABLE "sys_job_name" (
  "name" varchar(190) COLLATE "C" NOT NULL,
  "known" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_job_name" PRIMARY KEY ("name")
)
CREATE TABLE "sys_job_count" (
  "workspace_id" uuid NOT NULL,
  "request" varchar(32) COLLATE "C" NOT NULL,
  "count" bigint NOT NULL,
  "at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_job_count" PRIMARY KEY ("workspace_id", "request")
)
CREATE TABLE "sys_schedule" (
  "workspace_id" uuid NOT NULL,
  "name" varchar(190) COLLATE "C" NOT NULL,
  "says" varchar(1000) COLLATE "C" NOT NULL,
  "next" timestamptz(3) NOT NULL,
  "gone_at" timestamptz(3),
  "latest" timestamptz(3),
  "run" uuid,
  "due_first" timestamptz(3),
  "due_last" timestamptz(3),
  "began" timestamptz(3),
  "left_out" bigint NOT NULL,
  "failed_since" timestamptz(3),
  "failed_code" varchar(190) COLLATE "C",
  CONSTRAINT "PK sys_schedule" PRIMARY KEY ("workspace_id", "name")
)
CREATE TABLE "sys_plan" (
  "plan" varchar(71) COLLATE "C" NOT NULL,
  "first" timestamptz(3) NOT NULL,
  "list" jsonb NOT NULL,
  CONSTRAINT "PK sys_plan" PRIMARY KEY ("plan")
)
CREATE TABLE "sys_plan_now" (
  "one" smallint NOT NULL,
  "plan" varchar(71) COLLATE "C" NOT NULL,
  "is_done" boolean NOT NULL,
  CONSTRAINT "PK sys_plan_now" PRIMARY KEY ("one")
)
CREATE TABLE "sys_directory" (
  "id" uuid NOT NULL,
  "name" varchar(63) COLLATE "C" NOT NULL,
  "database" varchar(63) COLLATE "C",
  "placement" varchar(63) COLLATE "C",
  "state" varchar(16) COLLATE "C" NOT NULL,
  "epoch" bigint NOT NULL,
  "created_at" timestamptz(3) NOT NULL,
  CONSTRAINT "PK sys_directory" PRIMARY KEY ("id"),
  CONSTRAINT "UQ sys_directory" UNIQUE ("name")
)
CREATE TABLE "sys_directory_home" (
  "one" smallint NOT NULL,
  "directory" varchar(64) COLLATE "C" NOT NULL,
  "shared" varchar(64) COLLATE "C" NOT NULL,
  "move" varchar(8) COLLATE "C" NOT NULL,
  "mark" varchar(32) COLLATE "C" NOT NULL,
  CONSTRAINT "PK sys_directory_home" PRIMARY KEY ("one")
)
CREATE TABLE "sys_token_key" (
  "id" uuid NOT NULL,
  "key" varchar(43) COLLATE "C" NOT NULL,
  "made_at" timestamptz(3) NOT NULL,
  "ends_at" timestamptz(3),
  CONSTRAINT "PK sys_token_key" PRIMARY KEY ("id")
)
CREATE TABLE "sys_workspace" (
  "workspace_id" uuid NOT NULL,
  "state" varchar(16) COLLATE "C" NOT NULL,
  "epoch" bigint NOT NULL,
  "home" varchar(64) COLLATE "C",
  CONSTRAINT "PK sys_workspace" PRIMARY KEY ("workspace_id")
)
CREATE INDEX "IX sys_record by leads_to" ON "sys_record" ("workspace_id", "leads_to" NULLS FIRST, "id")
CREATE INDEX "IX sys_record by ended_at" ON "sys_record" ("workspace_id", "ended_at" NULLS FIRST, "id")
CREATE INDEX "IX sys_taken" ON "sys_taken" ("workspace_id", "thing", "counts_with", "value" NULLS FIRST, "ends_at" NULLS FIRST)
CREATE INDEX "IX sys_change" ON "sys_change" ("workspace_id", "commit", "record")
CREATE INDEX "IX sys_made" ON "sys_made" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_request_key" ON "sys_request_key" ("workspace_id", "saved_at")
CREATE INDEX "IX sys_trash by deletion" ON "sys_trash" ("workspace_id", "deletion", "record")
CREATE INDEX "IX sys_trash by at" ON "sys_trash" ("workspace_id", "at", "record")
CREATE INDEX "IX sys_trash_link" ON "sys_trash_link" ("workspace_id", "field", "record")
CREATE INDEX "IX sys_member_role" ON "sys_member_role" ("workspace_id", "role")
CREATE INDEX "IX sys_token" ON "sys_token" ("workspace_id", "member_id")
CREATE INDEX "IX sys_token_secret" ON "sys_token_secret" ("workspace_id", "token_id")
CREATE INDEX "IX sys_sign_in" ON "sys_sign_in" ("user_id")
CREATE INDEX "IX sys_try by about" ON "sys_try" ("about", "ends_at")
CREATE INDEX "IX sys_try by ends_at" ON "sys_try" ("ends_at")
CREATE INDEX "IX sys_job by workspace" ON "sys_job" ("state", "workspace_id", "at", "id")
CREATE INDEX "IX sys_job by at" ON "sys_job" ("state", "at")
CREATE INDEX "IX sys_job_count by at" ON "sys_job_count" ("at")
CREATE INDEX "IX sys_schedule by name" ON "sys_schedule" ("name", "next")
CREATE INDEX "IX sys_schedule by gone_at" ON "sys_schedule" ("gone_at" NULLS FIRST)
CREATE INDEX "IX sys_schedule by failed_since" ON "sys_schedule" ("failed_since" NULLS FIRST)
ALTER TABLE "sys_member_role" ADD CONSTRAINT "FK sys_member_role" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "sys_member" ("workspace_id", "id") ON DELETE RESTRICT
ALTER TABLE "sys_token" ADD CONSTRAINT "FK sys_token" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "sys_member" ("workspace_id", "id") ON DELETE RESTRICT
ALTER TABLE "sys_token_secret" ADD CONSTRAINT "FK sys_token_secret" FOREIGN KEY ("workspace_id", "token_id") REFERENCES "sys_token" ("workspace_id", "id") ON DELETE RESTRICT
ALTER TABLE "sys_user_password" ADD CONSTRAINT "FK sys_user_password" FOREIGN KEY ("user_id") REFERENCES "sys_user" ("id") ON DELETE RESTRICT
ALTER TABLE "sys_sign_in" ADD CONSTRAINT "FK sys_sign_in" FOREIGN KEY ("user_id") REFERENCES "sys_user" ("id") ON DELETE RESTRICT`;
const hashes: Record<string, string> = {
  "PK sys_directory": "f523885b9a",
  "UQ sys_directory": "e0c18b5c61",
  "PK sys_token_key": "fe0614b94d",
  "PK sys_workspace": "da8e5b4145",
  "PK sys_directory_home": "1f81327912",
  "PK sys_record": "c14c4921bb",
  "PK sys_counter": "aefe75fbfa",
  "PK sys_commit": "aed8daae0a",
  "PK sys_change": "3142ff791e",
  "PK sys_change_values": "9b97540ef8",
  "PK sys_change_large": "cbb22bc19e",
  "PK sys_emptied": "329ac7846a",
  "PK sys_made": "34e395ad1e",
  "PK sys_request_key": "73496d6e66",
  "IX sys_record by leads_to": "4e783cb837",
  "IX sys_record by ended_at": "33086dbf30",
  "PK sys_taken": "32fc36ced5",
  "IX sys_taken": "19ea991b36",
  "IX sys_change": "412d2eb238",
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
  "PK sys_token": "2af659c1ba",
  "IX sys_token": "6729ce2504",
  "FK sys_token": "6eea3ae396",
  "PK sys_token_secret": "f82893169c",
  "IX sys_token_secret": "506eb69d11",
  "FK sys_token_secret": "2f3b05be47",
  "PK sys_user": "fba4dec570",
  "UQ sys_user": "6f4717a38d",
  "PK sys_user_password": "166912d137",
  "FK sys_user_password": "d96a512026",
  "PK sys_sign_in": "4b16b9472b",
  "IX sys_sign_in": "af404fa64c",
  "FK sys_sign_in": "71fa0ebe2e",
  "PK sys_link": "15132dbcd1",
  "UQ sys_link": "6b71024fde",
  "PK sys_try": "b8f21e89dc",
  "IX sys_try by about": "a46243bfe5",
  "IX sys_try by ends_at": "6d777b03ac",
  "PK sys_job": "10bc859436",
  "IX sys_job by workspace": "a83f449941",
  "IX sys_job by at": "10bc115a05",
  "PK sys_job_name": "165f029751",
  "PK sys_job_count": "ef777ea09b",
  "IX sys_job_count by at": "c105104b3a",
  "PK sys_schedule": "3e5d080c0f",
  "IX sys_schedule by name": "3818fab89e",
  "IX sys_schedule by gone_at": "84d3645229",
  "IX sys_schedule by failed_since": "1fdcadf9f5",
  "PK sys_plan": "2e4d527ae7",
  "PK sys_plan_now": "7e969720d8",
};
const named = (sql: string) =>
  sql.replace(/"([PIFU][KXQ]) (\w+)( by \w+)?"/g, (whole: string, kind: string, table: string) => {
    return `"sys_${kind.toLowerCase()}_${table}_${hashes[whole.slice(1, -1)]}"`;
  });
const expected = named(tables);
const asInMariadb = (sql: string) =>
  sql
    .replaceAll('COLLATE "C"', "COLLATE utf8mb4_nopad_bin")
    .replaceAll("timestamptz(3)", "datetime(3)")
    .replaceAll("jsonb", "json")
    .replaceAll(" NULLS FIRST", "")
    // There, the part for everything later stands in the statement that makes the table.
    .replaceAll(/\nCREATE TABLE "\w+_rest" .+/g, "")
    .replaceAll(
      / PARTITION BY RANGE (.+)/g,
      " COMMENT = 'Split by month' PARTITION BY RANGE COLUMNS $1 (PARTITION `rest` VALUES LESS THAN (MAXVALUE))",
    )
    .replaceAll("\n)", "\n) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin")
    .replaceAll('"', "`");
/** All of an app without collections, but for `sys_member` and its folded forms. */
const ofFramework = (engine: Engine) => tablesIn(engine, modelOf()).filter(({ name }) => !ofMembers.includes(name));

test("RFC 23 to 25, 35, 38, 39, 43, 45 and 52: all tables on PostgreSQL, with the names of their keys and indexes", () => {
  assert.equal(createStatements("postgres", ofFramework("postgres")).join("\n"), expected);
});

test("RFC 23 to 25, 35, 38, 39, 43, 45 and 52, RFC 17 rules 6, 7 and 26: all tables on MariaDB", () => {
  assert.equal(createStatements("mariadb", ofFramework("mariadb")).join("\n"), asInMariadb(expected));
});

test("RFC 24, 35, 38, 39, 43, 45 and 52: they stand once for all collections, those of the workspaces last", () => {
  assert.deepEqual(
    tablesIn("postgres").map(({ name }) => name),
    [
      ...["csat__survey", "customer", "sys_fold1_customer_068e0e66e4", "team", "sys_fold1_team_a505259b9f"],
      ...["ticket", "sys_fold1_ticket_9d63f9365f", ...ofMembers, ...names, ...accounts, ...jobs, ...workspaces],
    ],
  );
});

test("each key and each index begins with the workspace, but in the list of emptied months, the list of workspaces, the key for tokens, the tables of accounts and the indexes of jobs", () => {
  const all = tablesIn("postgres");
  const shared = all.filter(({ columns }) => !columns.some((column) => column.name === "workspace_id"));
  assert.deepEqual(
    shared.map(({ name }) => name),
    [
      "sys_emptied",
      ...accounts,
      "sys_job_name",
      "sys_plan",
      "sys_plan_now",
      "sys_directory",
      "sys_directory_home",
      "sys_token_key",
    ],
  );
  // RFC 43 rule 31: what is due is looked for in all workspaces.
  const across: Readonly<Record<string, string[]>> = {
    sys_job: ["state workspace_id at id", "state at"],
    sys_job_count: ["at"], // Old rows are removed in all of them at once.
    sys_schedule: ["name next", "gone_at", "failed_since"],
  };
  const acrossAll = (name: string) => across[name] ?? [];
  for (const { name, columns, keys } of all.filter((table) => !shared.includes(table))) {
    assert.deepEqual([columns[0]?.name, columns[0]?.required], ["workspace_id", true], name);
    assert.deepEqual(
      keys.filter((key) => key.columns[0] !== "workspace_id").map((key) => key.columns.join(" ")),
      acrossAll(name),
    );
    assert.equal(keys.filter(({ kind }) => kind === "pk").length, 1, name);
  }
});

test("(S) RFC 24 rule 42, RFC 35 rule 39, RFC 43 and RFC 45 rule 38: they are no collections, so no name in the model leads to one", () => {
  const inModel = [...model.collections, ...model.core].map(({ owner, id }) => `${owner} ${id}`);
  const ofCore = [...names, ...accounts, ...jobs, ...workspaces];
  const own = tablesIn("postgres").filter(({ name }) => ofCore.includes(name));
  assert.deepEqual(
    own.map(({ collection }) => collection),
    ofCore.map((id) => ({ owner: "core", id })),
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

test("(S) RFC 35 rule 39, RFC 43 and RFC 45 rule 38: no collection has the name of such a table, and no relation points to one", () => {
  for (const name of [...workspaces, ...accounts, ...jobs]) {
    const note = realCollection(app("col_note"), "note", []);
    assert.deepEqual(
      refusalsOf({ ...note, name, plural: name }),
      ["schema.reserved_name", "schema.reserved_name"],
      name,
    );
    const toAccount: Field = {
      ...{ ...app("fld_a"), name: "a", type: "relation", target: { owner: "core", id: name }, global: false },
      ...{ onDelete: "restrict", required: false, unique: false },
    };
    assert.deepEqual(refusalsOf({ ...note, fields: [toAccount] }), ["schema.unknown_collection"], name);
  }
});
