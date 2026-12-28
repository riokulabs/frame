import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatements, type Engine, tablesOf } from "@unpublished/database";
import type { Field, Model, Ref } from "@unpublished/schema";
import { literal } from "../../src/tables/tables.ts";
import { app, collection, model, modelOf } from "../fixtures/helpdesk-model.ts";

const engines = ["postgres", "mariadb"] as const;
const statements = (engine: Engine, of: Model = model): readonly string[] => {
  const built = tablesOf(engine, of);
  assert.ok(built.ok, JSON.stringify(built));
  return createStatements(engine, built.tables);
};
/** The hash of a name is tested where the names are made. */
const withoutHashes = (text: string) => text.replace(/(sys_(?:pk|uq|ix|fk)_\w+)_[0-9a-f]{10}\b/g, "$1");
const about = (engine: Engine, table: string) =>
  statements(engine)
    .filter((text) => new RegExp(`(?:^CREATE TABLE|^ALTER TABLE| ON) .${table}. `).test(text))
    .map(withoutHashes);

test("RFC 17 rules 16 to 21: the statements of ticket on PostgreSQL", () => {
  assert.deepEqual(about("postgres", "ticket"), [
    `CREATE TABLE "ticket" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "version" bigint NOT NULL,
  "edit_version" bigint NOT NULL,
  "created_at" timestamptz(3) NOT NULL,
  "created_by" uuid,
  "updated_at" timestamptz(3) NOT NULL,
  "updated_by" uuid,
  "number" bigint NOT NULL,
  "subject" varchar(256) COLLATE "C" NOT NULL,
  "priority" varchar(64) COLLATE "C" NOT NULL DEFAULT E'normal',
  "requester_id" uuid NOT NULL,
  "team_id" uuid,
  "assignee_id" uuid,
  "resolution" text COLLATE "C",
  "status" varchar(64) COLLATE "C" NOT NULL DEFAULT E'st_open',
  CONSTRAINT "sys_pk_ticket" PRIMARY KEY ("workspace_id", "id"),
  CONSTRAINT "sys_uq_ticket" UNIQUE ("workspace_id", "number")
)`,
    `CREATE INDEX "sys_ix_ticket" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "status" NULLS FIRST, "updated_at", "id")`,
    `CREATE INDEX "sys_ix_ticket" ON "ticket" ("workspace_id", "requester_id" NULLS FIRST, "created_at", "id")`,
    `CREATE INDEX "sys_ix_ticket" ON "ticket" ("workspace_id", "assignee_id" NULLS FIRST, "id")`,
    ...[
      ["requester_id", "customer"],
      ["team_id", "team"],
      ["assignee_id", "sys_member"],
    ].map(
      ([column, target]) =>
        `ALTER TABLE "ticket" ADD CONSTRAINT "sys_fk_ticket" FOREIGN KEY ("workspace_id", "${column}") ` +
        `REFERENCES "${target}" ("workspace_id", "id") ON DELETE RESTRICT`,
    ),
  ]);
});

test("RFC 17 rules 16 to 21 and 26: the statements of ticket on MariaDB", () => {
  assert.deepEqual(about("mariadb", "ticket"), [
    `CREATE TABLE \`ticket\` (
  \`workspace_id\` uuid NOT NULL,
  \`id\` uuid NOT NULL,
  \`version\` bigint NOT NULL,
  \`edit_version\` bigint NOT NULL,
  \`created_at\` datetime(3) NOT NULL,
  \`created_by\` uuid,
  \`updated_at\` datetime(3) NOT NULL,
  \`updated_by\` uuid,
  \`number\` bigint NOT NULL,
  \`subject\` varchar(256) COLLATE utf8mb4_nopad_bin NOT NULL,
  \`priority\` varchar(64) COLLATE utf8mb4_nopad_bin NOT NULL DEFAULT 'normal',
  \`requester_id\` uuid NOT NULL,
  \`team_id\` uuid,
  \`assignee_id\` uuid,
  \`resolution\` mediumtext COLLATE utf8mb4_nopad_bin,
  \`status\` varchar(64) COLLATE utf8mb4_nopad_bin NOT NULL DEFAULT 'st_open',
  CONSTRAINT \`sys_pk_ticket\` PRIMARY KEY (\`workspace_id\`, \`id\`),
  CONSTRAINT \`sys_uq_ticket\` UNIQUE (\`workspace_id\`, \`number\`)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`,
    "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `team_id`, `status`, `updated_at`, `id`)",
    "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `requester_id`, `created_at`, `id`)",
    "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `assignee_id`, `id`)",
    ...[
      ["requester_id", "customer"],
      ["team_id", "team"],
      ["assignee_id", "sys_member"],
    ].map(
      ([column, target]) =>
        `ALTER TABLE \`ticket\` ADD CONSTRAINT \`sys_fk_ticket\` FOREIGN KEY (\`workspace_id\`, \`${column}\`) ` +
        `REFERENCES \`${target}\` (\`workspace_id\`, \`id\`) ON DELETE RESTRICT`,
    ),
  ]);
});

test("RFC 17: sys_member on PostgreSQL, with the names that the RFC prints", () => {
  assert.equal(
    statements("postgres").find((text) => text.startsWith('CREATE TABLE "sys_member"')),
    `CREATE TABLE "sys_member" (
  "workspace_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "version" bigint NOT NULL,
  "edit_version" bigint NOT NULL,
  "created_at" timestamptz(3) NOT NULL,
  "created_by" uuid,
  "updated_at" timestamptz(3) NOT NULL,
  "updated_by" uuid,
  "user_id" uuid,
  "kind" varchar(16) COLLATE "C" NOT NULL,
  "state" varchar(16) COLLATE "C" NOT NULL,
  "name" varchar(512) COLLATE "C",
  CONSTRAINT "sys_pk_sys_member_c4af15e185" PRIMARY KEY ("workspace_id", "id"),
  CONSTRAINT "sys_uq_sys_member_d5ec8e19d4" UNIQUE ("workspace_id", "user_id")
)`,
  );
});

test("RFC 17 rules 7 and 26: sys_member on MariaDB", () => {
  assert.deepEqual(about("mariadb", "sys_member"), [
    `CREATE TABLE \`sys_member\` (
  \`workspace_id\` uuid NOT NULL,
  \`id\` uuid NOT NULL,
  \`version\` bigint NOT NULL,
  \`edit_version\` bigint NOT NULL,
  \`created_at\` datetime(3) NOT NULL,
  \`created_by\` uuid,
  \`updated_at\` datetime(3) NOT NULL,
  \`updated_by\` uuid,
  \`user_id\` uuid,
  \`kind\` varchar(16) COLLATE utf8mb4_nopad_bin NOT NULL,
  \`state\` varchar(16) COLLATE utf8mb4_nopad_bin NOT NULL,
  \`name\` varchar(512) COLLATE utf8mb4_nopad_bin,
  CONSTRAINT \`sys_pk_sys_member\` PRIMARY KEY (\`workspace_id\`, \`id\`),
  CONSTRAINT \`sys_uq_sys_member\` UNIQUE (\`workspace_id\`, \`user_id\`)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin`,
  ]);
});

test("RFC 17 rule 21: every table stands before the first foreign key, also when two point to each other", () => {
  const to = (id: string, target: Ref): Field => ({
    ...{ ...app(id), name: "other", type: "relation", target, global: false, onDelete: "restrict" },
    ...{ required: false, unique: false },
  });
  const post = collection(app("col_post"), "post", [to("fld_po", app("col_thread"))]);
  const thread = collection(app("col_thread"), "thread", [to("fld_th", app("col_post"))]);
  const withIndex = [
    "sys_record",
    "sys_record",
    "sys_taken",
    "sys_change",
    "sys_made",
    "sys_request_key",
    "sys_trash",
    "sys_trash",
    "sys_trash_link",
    "sys_member_role",
    "sys_token",
    "sys_token_secret",
    "sys_sign_in",
    "sys_try",
    "sys_try",
    "sys_job",
    "sys_job",
    "sys_job_count",
    "sys_schedule",
    "sys_schedule",
    "sys_schedule",
  ];
  const ofFramework = [
    ...["sys_record", "sys_taken", "sys_counter", "sys_commit", "sys_change", "sys_change_values", "sys_change_large"],
    ...["sys_emptied", "sys_made", "sys_request_key", "sys_trash", "sys_trash_link"],
    ...["sys_member_role", "sys_access", "sys_token", "sys_token_secret"],
    ...["sys_user", "sys_user_password", "sys_sign_in", "sys_link", "sys_try"],
    ...["sys_job", "sys_job_name", "sys_job_count", "sys_schedule", "sys_plan", "sys_plan_now"],
    ...["sys_directory", "sys_directory_home", "sys_token_key", "sys_workspace"],
  ];
  for (const engine of engines) {
    const made = statements(engine, modelOf(post, thread)).filter((text) => !text.includes(" PARTITION OF "));
    const kinds = made.map((text) => text.replace(/^(\w+ \w+) .(\w+).*$/s, "$1 $2"));
    assert.deepEqual(
      kinds.map((text) => text.replace(/_[0-9a-f]{10}$/, "")),
      [
        ...["CREATE TABLE post", "CREATE TABLE thread", "CREATE TABLE sys_member", "CREATE TABLE sys_fold1_sys_member"],
        ...ofFramework.map((name) => `CREATE TABLE ${name}`),
        ...[
          "CREATE INDEX sys_ix_post",
          "CREATE INDEX sys_ix_thread",
          "CREATE INDEX sys_ix_sys_fold1_sys_member_6609a5c022",
        ],
        ...withIndex.map((name) => `CREATE INDEX sys_ix_${name}`),
        ...[
          "ALTER TABLE post",
          "ALTER TABLE thread",
          "ALTER TABLE sys_fold1_sys_member",
          "ALTER TABLE sys_member_role",
        ],
        ...["ALTER TABLE sys_token", "ALTER TABLE sys_token_secret"],
        ...["ALTER TABLE sys_user_password", "ALTER TABLE sys_sign_in"],
      ],
    );
  }
});

const settings = { required: false, unique: false } as const;
const choice = (value: string): Field => ({
  ...{ ...app("fld_a"), name: "a", type: "enum", options: [value], default: value },
  ...settings,
});
const defaultsIn = (engine: Engine, ...fields: Field[]) => {
  const [created = ""] = statements(engine, modelOf(collection(app("col_one"), "one", fields)));
  // The lines of the fields, without the one of the primary key. A text can hold a DEFAULT of its own.
  return created
    .split(",\n  ")
    .slice(8, -1)
    .map((line) => line.replace(/^.*? DEFAULT /s, ""));
};

test("RFC 17 rule 24: a default cannot end its text", () => {
  const texts: [value: string, inside: string][] = [
    ["it's", "it''s"],
    ["\\", "\\\\"],
    ["\\'", "\\\\''"],
    ["'\\", "''\\\\"],
    ["$& $' $1", "$& $'' $1"],
    ["two\nlines", "two\nlines"],
    ["', \"b\" text DEFAULT '", "'', \"b\" text DEFAULT ''"],
    ["\\', `b` text DEFAULT \\'", "\\\\'', `b` text DEFAULT \\\\''"],
    ["'); DROP TABLE one; --", "''); DROP TABLE one; --"],
  ];
  for (const [value, inside] of texts) {
    assert.deepEqual(defaultsIn("postgres", choice(value)), [`E'${inside}'`]);
    assert.deepEqual(defaultsIn("mariadb", choice(value)), [`'${inside}'`]);
  }
});

test("RFC 17 rules 9 and 24: a default of every type that may have one", () => {
  const field = (name: string) => ({ ...app(`fld_${name}`), name });
  const fields: Field[] = [
    { ...field("b"), type: "integer", default: -3, ...settings },
    { ...field("c"), type: "decimal", precision: 9, scale: 2, default: "-1.50", ...settings },
    { ...field("d"), type: "bigint", default: "9223372036854775807", ...settings },
    { ...field("e"), type: "date", default: "2026-12-23", ...settings },
    { ...field("f"), type: "time", default: "10:00:00", ...settings },
    { ...field("g"), type: "datetime", default: "2026-12-23T10:00:00.5Z", ...settings },
    { ...field("h"), type: "float", default: 1e-7, required: false },
    { ...field("i"), type: "boolean", default: true, required: true },
    { ...field("j"), type: "enum", options: ["x", "y"], default: "y", ...settings },
  ];
  assert.deepEqual(defaultsIn("postgres", ...fields), [
    ...["-3", "E'-1.50'", "E'9223372036854775807'", "E'2026-12-23'", "E'10:00:00'"],
    ...["E'2026-12-23T10:00:00.5Z'", "1e-7", "true", "E'y'"],
  ]);
  assert.deepEqual(defaultsIn("mariadb", ...fields), [
    ...["-3", "'-1.50'", "'9223372036854775807'", "'2026-12-23'", "'10:00:00'"],
    ...["'2026-12-23T10:00:00.5'", "1e-7", "true", "'y'"],
  ]);
});

test("RFC 17 rule 24: false, 0 and an empty text are defaults too", () => {
  const fields: Field[] = [
    { ...app("fld_a"), name: "a", type: "boolean", default: false, required: true },
    { ...app("fld_b"), name: "b", type: "integer", default: 0, ...settings },
    { ...app("fld_c"), name: "c", type: "enum", options: [""], default: "", ...settings },
  ];
  assert.deepEqual(defaultsIn("postgres", ...fields), ["false", "0", "E''"]);
  assert.deepEqual(defaultsIn("mariadb", ...fields), ["false", "0", "''"]);
});

test("RFC 17 rule 20: a name cannot end its quotation", () => {
  const name = 'a"b`c';
  const keys = [{ name, kind: "pk", columns: [name] }] as const;
  const table = { name, collection: app("col_a"), columns: [], keys };
  assert.deepEqual(createStatements("postgres", [table]), [
    'CREATE TABLE "a""b`c" (\n  CONSTRAINT "a""b`c" PRIMARY KEY ("a""b`c")\n)',
  ]);
  assert.match(createStatements("mariadb", [table])[0] ?? "", /^CREATE TABLE `a"b``c` \(\n {2}CONSTRAINT `a"b``c` /);
});

test("RFC 19 rule 57: only a text, a finite number, true and false are written into a statement", () => {
  const hostile = { toString: () => "0); DROP TABLE ticket; --" };
  for (const value of [hostile, ["0"], Number.NaN, Number.POSITIVE_INFINITY, 1n, null, undefined]) {
    assert.throws(() => literal("postgres", value as string), TypeError);
  }
  assert.deepEqual(
    [literal("postgres", 1.5), literal("mariadb", false), literal("mariadb", "it's")],
    ["1.5", "false", "'it''s'"],
  );
});
