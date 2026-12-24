// RFC 49 rules 20 and 27: the steps when a plugin adds fields to a collection of the app, goes and comes back.
import { test } from "node:test";
import type { Field, IndexPart } from "@unpublished/schema";
import { csat } from "../fixtures/helpdesk-model.ts";
import {
  addColumn,
  addUnique,
  change,
  check,
  code,
  findRepeated,
  foreignKey,
  link,
  loose,
  noForeignKey,
  noIndex,
  price,
  type State,
  setDefault,
  survey,
  surveyLink,
  team,
  teamIndex,
  ticket,
} from "../support/steps.ts";

const level: Field = {
  ...{ ...csat("fld_level"), name: "level", type: "integer", min: 0, max: 9, ...loose },
  default: 3,
};
const cost = change(price, csat("fld_cost"));
const token = change(code, { ...csat("fld_token"), unique: true });
const colTicket = { owner: "app", id: "col_ticket" };
const byLevel: IndexPart[][] = [[{ field: csat("fld_level") }]];

const none: State = { model: [team, ticket([])] };
const on = (fields: Field[], indexes: IndexPart[][] = []): State => ({ model: [team, ticket(fields, indexes)] });
const off = (...fields: Field[]): State => ({
  model: [team, ticket([])],
  hiddenFields: fields.map((field) => ({ collection: colTicket, field })),
});

const levelIndex = {
  postgres: [
    "add-index sys_ix_ticket",
    'CREATE INDEX CONCURRENTLY "sys_ix_ticket" ON "ticket" ("workspace_id", "level" NULLS FIRST, "id")',
  ],
  mariadb: [
    "add-index sys_ix_ticket",
    "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `level`, `id`) ALGORITHM=NOCOPY LOCK=NONE",
  ],
};
const findBroken = {
  postgres: [
    "find-broken sys_fk_ticket",
    `SELECT r."workspace_id", r."id" FROM "ticket" AS r LEFT JOIN "team" AS t ` +
      `ON t."workspace_id" = r."workspace_id" AND t."id" = r."team_id" WHERE r."team_id" IS NOT NULL AND t."id" IS NULL`,
  ],
  mariadb: [
    "find-broken sys_fk_ticket",
    `SELECT r.\`workspace_id\`, r.\`id\` FROM \`ticket\` AS r LEFT JOIN \`team\` AS t ` +
      "ON t.`workspace_id` = r.`workspace_id` AND t.`id` = r.`team_id` WHERE r.`team_id` IS NOT NULL AND t.`id` IS NULL",
  ],
};

test("rule 20: a field that a plugin adds comes empty, and its default is a step of its own", () => {
  check(none, on([level]), {
    postgres: { expand: [addColumn.postgres("level", "bigint"), setDefault.postgres("level", "SET DEFAULT 3")] },
    mariadb: { expand: [addColumn.mariadb("level", "bigint"), setDefault.mariadb("level", "SET DEFAULT 3")] },
  });
});

test("rule 27: a hidden field loses its default at once and the indexes of its plugin later, and comes back with both", () => {
  check(on([level], byLevel), off(level), {
    postgres: { expand: [setDefault.postgres("level", "DROP DEFAULT")], contract: [noIndex.postgres] },
    mariadb: { expand: [setDefault.mariadb("level", "DROP DEFAULT")], contract: [noIndex.mariadb] },
  });
  check(off(level), on([level], byLevel), {
    postgres: { expand: [setDefault.postgres("level", "SET DEFAULT 3"), levelIndex.postgres] },
    mariadb: { expand: [setDefault.mariadb("level", "SET DEFAULT 3"), levelIndex.mariadb] },
  });
});

test("rule 27: a hidden relation loses its foreign key at once and keeps its index, and the key comes back later", () => {
  for (const unique of [false, true]) {
    const relation = change(surveyLink, { unique });
    check(on([relation]), off(relation), {
      postgres: { expand: [noForeignKey("ticket").postgres] },
      mariadb: { expand: [noForeignKey("ticket").mariadb] },
    });
    check(off(relation), on([relation]), {
      postgres: { contract: [findBroken.postgres, foreignKey("ticket", "team_id").postgres] },
      mariadb: { contract: [findBroken.mariadb, foreignKey("ticket", "team_id").mariadb] },
    });
  }
});

test("rule 27: every column and a unique index of a hidden field stay", () => {
  check(on([cost, token]), off(cost, token), { postgres: {}, mariadb: {} });
  check(off(cost, token), on([cost, token]), { postgres: {}, mariadb: {} });
});

test("rules 23 and 27: a hidden collection keeps the default of its own field, which has the same ID as an added one", () => {
  const before: State = { model: [team, ticket([level]), survey(level)] };
  check(
    before,
    { ...off(level), hidden: [survey(level)] },
    {
      postgres: { expand: [setDefault.postgres("level", "DROP DEFAULT")] },
      mariadb: { expand: [setDefault.mariadb("level", "DROP DEFAULT")] },
    },
  );
});

test("rule 27: a hidden field stays as it is while the app changes the same table", () => {
  const before = off(level, surveyLink);
  const owner = change(link, { id: "fld_owner", name: "owner" });
  check(
    before,
    { ...before, model: [team, ticket([change(level, { owner: "app", id: "fld_due", name: "due" })])] },
    {
      postgres: { expand: [addColumn.postgres("due", "bigint"), setDefault.postgres("due", "SET DEFAULT 3")] },
      mariadb: { expand: [addColumn.mariadb("due", "bigint"), setDefault.mariadb("due", "SET DEFAULT 3")] },
    },
  );
  check(
    { ...before, model: [team, ticket([owner])] },
    { ...before, model: [team, ticket([change(owner, { unique: true })])] },
    {
      postgres: {
        contract: [findRepeated.postgres("owner_id"), addUnique.postgres("owner_id"), noIndex.postgres],
      },
      mariadb: {
        contract: [findRepeated.mariadb("owner_id"), addUnique.mariadb("owner_id"), noIndex.mariadb],
      },
    },
  );
});

test("rule 27 and RFC 19 rule 13: a hidden relation gets an index of its own before that of the plugin goes", () => {
  const listed: IndexPart[][] = [[{ field: csat("fld_link") }, { system: "createdAt" }]];
  const noListed = { postgres: noIndex.postgres, mariadb: noIndex.mariadb };
  check(on([surveyLink], listed), off(surveyLink), {
    postgres: { expand: [noForeignKey("ticket").postgres], contract: [teamIndex.postgres, noListed.postgres] },
    mariadb: { expand: [noForeignKey("ticket").mariadb], contract: [teamIndex.mariadb, noListed.mariadb] },
  });
});
