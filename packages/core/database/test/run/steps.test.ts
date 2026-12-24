// RFC 19 rules 2 to 4, 9, 13 and 56: the steps for what is added or gets stricter, as text. No server is asked.
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { app } from "../fixtures/helpdesk-model.ts";
import {
  addColumn,
  addUnique,
  allowEmpty,
  byCode,
  byTeamAndCode,
  change,
  check,
  code,
  columnsOfAll,
  findEmpty,
  findRepeated,
  foreignKey,
  having,
  link,
  loose,
  noIndex,
  noUnique,
  setDefault,
  setRequired,
  status,
  team,
  teamIndex,
  text9,
  ticket,
} from "../support/steps.ts";

/** A text of a list has a default in its column, and one that anybody writes has none (RFC 17 rule 9). */
const level: Field = {
  ...app("fld_level"),
  name: "level",
  type: "enum",
  options: ["a", "b", "\\'", "it's \\"],
  ...loose,
};
const levels = { postgres: 'varchar(64) COLLATE "C"', mariadb: "varchar(64) COLLATE utf8mb4_nopad_bin" };

test("rule 2: a new collection gets its table with its indexes, then its foreign keys", () => {
  check({ model: [team] }, having(link), {
    postgres: {
      expand: [
        [
          "create-table ticket",
          `CREATE TABLE "ticket" (\n${columnsOfAll('"', "timestamptz(3)").join("")}  "team_id" uuid,\n` +
            '  CONSTRAINT "sys_pk_ticket" PRIMARY KEY ("workspace_id", "id")\n)',
          'CREATE INDEX "sys_ix_ticket" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "id")',
        ],
        foreignKey("ticket", "team_id").postgres,
      ],
    },
    mariadb: {
      expand: [
        [
          "create-table ticket",
          `CREATE TABLE \`ticket\` (\n${columnsOfAll("`", "datetime(3)").join("")}  \`team_id\` uuid,\n` +
            "  CONSTRAINT `sys_pk_ticket` PRIMARY KEY (`workspace_id`, `id`)\n) " +
            "ENGINE=InnoDB ROW_FORMAT=DYNAMIC DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin",
          "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `team_id`, `id`)",
        ],
        foreignKey("ticket", "team_id").mariadb,
      ],
    },
  });
});

test("rules 2, 3 and 56: a new field that is required and unique is so only while contracting", () => {
  // The text of the default is that of RFC 17 rule 24.
  check(having(), having(change(level, { required: true, unique: true, default: "it's \\" })), {
    postgres: {
      expand: [
        addColumn.postgres("level", 'varchar(64) COLLATE "C"'),
        setDefault.postgres("level", "SET DEFAULT E'it''s \\\\'"),
      ],
      contract: [
        ...[findEmpty.postgres("level"), findRepeated.postgres("level")],
        ...[setRequired.postgres("level"), addUnique.postgres("level")],
      ],
    },
    mariadb: {
      expand: [addColumn.mariadb("level", levels.mariadb), setDefault.mariadb("level", "SET DEFAULT 'it''s \\\\'")],
      contract: [
        ...[findEmpty.mariadb("level"), findRepeated.mariadb("level")],
        ...[
          setRequired.mariadb("level", `${levels.mariadb} NOT NULL DEFAULT 'it''s \\\\'`),
          addUnique.mariadb("level"),
        ],
      ],
    },
  });
});

test("rules 2 and 13: a new unique relation has an ordinary index until the unique one stands", () => {
  check(having(), having(change(link, { unique: true })), {
    postgres: {
      expand: [addColumn.postgres("team_id", "uuid"), teamIndex.postgres, foreignKey("ticket", "team_id").postgres],
      contract: [findRepeated.postgres("team_id"), addUnique.postgres("team_id"), noIndex.postgres],
    },
    mariadb: {
      expand: [addColumn.mariadb("team_id", "uuid"), teamIndex.mariadb, foreignKey("ticket", "team_id").mariadb],
      contract: [findRepeated.mariadb("team_id"), addUnique.mariadb("team_id"), noIndex.mariadb],
    },
  });
});

test("rule 2: a new state is filled with its first one, in both parts", () => {
  const fill = ["fill ticket.status", "st_open"];
  const type = "varchar(64) COLLATE utf8mb4_nopad_bin";
  check(having(), having(status), {
    postgres: {
      expand: [
        addColumn.postgres("status", 'varchar(64) COLLATE "C"'),
        ...[setDefault.postgres("status", "SET DEFAULT E'st_open'"), fill],
      ],
      contract: [fill, findEmpty.postgres("status"), setRequired.postgres("status")],
    },
    mariadb: {
      expand: [addColumn.mariadb("status", type), setDefault.mariadb("status", "SET DEFAULT 'st_open'"), fill],
      contract: [
        ...[fill, findEmpty.mariadb("status")],
        setRequired.mariadb("status", `${type} NOT NULL DEFAULT 'st_open'`),
      ],
    },
  });
});

test("rule 2: a listed index is added while expanding, and removed while contracting", () => {
  const both = { model: [team, ticket([link, code], [byCode, byTeamAndCode])] };
  const one = { model: [team, ticket([link, code], [byCode])] };
  const index = {
    postgres: `CREATE INDEX CONCURRENTLY "sys_ix_ticket" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "code" NULLS FIRST, "id")`,
    mariadb:
      "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `team_id`, `code`, `id`) ALGORITHM=NOCOPY LOCK=NONE",
  };
  // The relation has an index of its own only while no other one begins with it.
  check(one, both, {
    postgres: { expand: [["add-index sys_ix_ticket", index.postgres]], contract: [noIndex.postgres] },
    mariadb: { expand: [["add-index sys_ix_ticket", index.mariadb]], contract: [noIndex.mariadb] },
  });
  check(both, one, {
    postgres: { contract: [teamIndex.postgres, noIndex.postgres] },
    mariadb: { contract: [teamIndex.mariadb, noIndex.mariadb] },
  });
});

test("rule 2: an index of its own that is listed from now on is the same one", () => {
  const byTeam = { field: app("fld_team") };
  const listed = { model: [team, ticket([link, code], [[byTeam]])] };
  check(having(link, code), listed, { postgres: {}, mariadb: {} });
  check(listed, having(link, code), { postgres: {}, mariadb: {} });
  // Instead of another one, it was asked for. So it does not wait until that one goes.
  const other = { model: [team, ticket([link, code], [byTeamAndCode])] };
  for (const index of [[byTeam], [byTeam, { system: "id" } as const]]) {
    check(
      other,
      { model: [team, ticket([link, code], [index])] },
      {
        postgres: { expand: [teamIndex.postgres], contract: [noIndex.postgres] },
        mariadb: { expand: [teamIndex.mariadb], contract: [noIndex.mariadb] },
      },
    );
  }
});

test("rules 2 and 56: another default, and none", () => {
  const havingLevel = (value?: string, required = false) =>
    having(change(level, { required, ...(value === undefined ? {} : { default: value }) }));
  check(havingLevel("a"), havingLevel("\\'"), {
    postgres: { expand: [setDefault.postgres("level", "SET DEFAULT E'\\\\'''")] },
    mariadb: { expand: [setDefault.mariadb("level", "SET DEFAULT '\\\\'''")] },
  });
  // Without NULL, MariaDB would refuse a record that leaves the column out.
  check(havingLevel("a"), havingLevel(), {
    postgres: { expand: [setDefault.postgres("level", "DROP DEFAULT")] },
    mariadb: { expand: [setDefault.mariadb("level", "DROP DEFAULT")] },
  });
  check(havingLevel("a", true), havingLevel(undefined, true), {
    postgres: { expand: [setDefault.postgres("level", "DROP DEFAULT")] },
    mariadb: { expand: [setDefault.mariadb("level", "DROP DEFAULT")] },
  });
  const other = change(status, {
    initial: app("st_new"),
    states: [
      ...("states" in status ? status.states : []),
      { id: "st_new", name: "new", category: "active", effects: [] },
    ],
  });
  check(having(status), having(other), {
    postgres: { expand: [setDefault.postgres("status", "SET DEFAULT E'st_new'")] },
    mariadb: { expand: [setDefault.mariadb("status", "SET DEFAULT 'st_new'")] },
  });
});

test("rules 2 and 4: a field becomes required, with a fill value and without", () => {
  const required = having(change(code, { required: true }));
  const contract = {
    postgres: [findEmpty.postgres("code"), setRequired.postgres("code")],
    mariadb: [findEmpty.mariadb("code"), setRequired.mariadb("code", `${text9} NOT NULL`)],
  };
  check(having(code), required, { postgres: { contract: contract.postgres }, mariadb: { contract: contract.mariadb } });
  const fill = ["fill ticket.code", "none"];
  const filled = {
    postgres: { expand: [fill], contract: [fill, ...contract.postgres] },
    mariadb: { expand: [fill], contract: [fill, ...contract.mariadb] },
  };
  check(having(code), required, filled, "none");
});

test("rule 2: a field becomes optional and keeps its default", () => {
  check(having(change(level, { required: true, default: "a" })), having(change(level, { default: "a" })), {
    postgres: { expand: [allowEmpty.postgres("level")] },
    mariadb: { expand: [allowEmpty.mariadb("level", `${levels.mariadb} DEFAULT 'a'`)] },
  });
});

test("rule 2: a relation that is not unique any more gets its ordinary index first", () => {
  check(having(change(link, { unique: true })), having(link), {
    postgres: { expand: [teamIndex.postgres, noUnique.postgres] },
    mariadb: { expand: [teamIndex.mariadb, noUnique.mariadb] },
  });
});
