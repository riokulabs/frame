// RFC 19 rules 2, 5 to 7 and 9: the steps for what goes, or may be empty from now on, as text. No server is asked.
import { test } from "node:test";
import {
  allowEmpty,
  change,
  check,
  code,
  foreignKey,
  having,
  link,
  noDefault,
  noForeignKey,
  noIndex,
  noUnique,
  price,
  setDefault,
  survey,
  surveyLink,
  team,
  text9,
} from "../support/steps.ts";

const removed = {
  postgres: (column: string) => [
    [`forget ticket.${column}`],
    [`drop-column ticket.${column}`, `ALTER TABLE "ticket" DROP COLUMN "${column}"`],
  ],
  mariadb: (column: string) => [
    [`forget ticket.${column}`],
    [`drop-column ticket.${column}`, `ALTER TABLE \`ticket\` DROP COLUMN \`${column}\`, ALGORITHM=INSTANT`],
  ],
};

test("rules 5 and 6: a removed required field loses its foreign key and may be empty at once", () => {
  const [forgetPostgres = [], dropPostgres = []] = removed.postgres("team_id");
  const [forgetMariadb = [], dropMariadb = []] = removed.mariadb("team_id");
  check(having(change(link, { required: true })), having(), {
    postgres: {
      expand: [noForeignKey("ticket").postgres, allowEmpty.postgres("team_id", noDefault("team_id"))],
      contract: [forgetPostgres, noIndex.postgres, dropPostgres],
    },
    mariadb: {
      expand: [noForeignKey("ticket").mariadb, allowEmpty.mariadb("team_id", "uuid")],
      contract: [forgetMariadb, noIndex.mariadb, dropMariadb],
    },
  });
});

test("rule 6: a removed required field with a default stays as it is until contracting", () => {
  check(having(change(code, { required: true, default: "a" })), having(), {
    postgres: { contract: removed.postgres("code") },
    mariadb: { contract: removed.mariadb("code") },
  });
});

test("rule 7: a removed unique field has no default from then on", () => {
  const [forgetPostgres = [], dropPostgres = []] = removed.postgres("code");
  const [forgetMariadb = [], dropMariadb = []] = removed.mariadb("code");
  const contract = {
    postgres: [forgetPostgres, noUnique.postgres, dropPostgres],
    mariadb: [forgetMariadb, noUnique.mariadb, dropMariadb],
  };
  check(having(change(code, { unique: true, default: "a", required: true })), having(), {
    postgres: { expand: [allowEmpty.postgres("code", noDefault("code"))], contract: contract.postgres },
    mariadb: { expand: [allowEmpty.mariadb("code", text9)], contract: contract.mariadb },
  });
  check(having(change(code, { unique: true, default: "a" })), having(), {
    postgres: { expand: [setDefault.postgres("code", "DROP DEFAULT")], contract: contract.postgres },
    mariadb: { expand: [setDefault.mariadb("code", "DROP DEFAULT")], contract: contract.mariadb },
  });
});

test("rule 2: a field with two columns goes with both, and its values once", () => {
  check(having(price), having(), {
    postgres: {
      contract: [...removed.postgres("price_amount"), removed.postgres("price_currency")[1] ?? []],
    },
    mariadb: {
      contract: [...removed.mariadb("price_amount"), removed.mariadb("price_currency")[1] ?? []],
    },
  });
});

test("rules 2 and 5: a removed collection loses its foreign keys at once, and its table while contracting", () => {
  check(
    having(link),
    { model: [team] },
    {
      postgres: {
        expand: [noForeignKey("ticket").postgres],
        contract: [["forget ticket"], ["drop-table ticket", 'DROP TABLE "ticket"']],
      },
      mariadb: {
        expand: [noForeignKey("ticket").mariadb],
        contract: [["forget ticket"], ["drop-table ticket", "DROP TABLE `ticket`"]],
      },
    },
  );
});

test("rule 2: a plugin is disabled, and enabled again", () => {
  const table = "csat__survey";
  const on = { model: [team, survey(surveyLink)] };
  const off = { model: [team], hidden: [survey(surveyLink)] };
  check(on, off, {
    postgres: { expand: [noForeignKey(table).postgres] },
    mariadb: { expand: [noForeignKey(table).mariadb] },
  });
  check(off, on, {
    postgres: {
      contract: [
        [
          `find-broken sys_fk_${table}`,
          `SELECT r."workspace_id", r."id" FROM "${table}" AS r LEFT JOIN "team" AS t ` +
            `ON t."workspace_id" = r."workspace_id" AND t."id" = r."team_id" WHERE r."team_id" IS NOT NULL AND t."id" IS NULL`,
        ],
        foreignKey(table, "team_id").postgres,
      ],
    },
    mariadb: {
      contract: [
        [
          `find-broken sys_fk_${table}`,
          `SELECT r.\`workspace_id\`, r.\`id\` FROM \`${table}\` AS r LEFT JOIN \`team\` AS t ` +
            "ON t.`workspace_id` = r.`workspace_id` AND t.`id` = r.`team_id` WHERE r.`team_id` IS NOT NULL AND t.`id` IS NULL",
        ],
        foreignKey(table, "team_id").mariadb,
      ],
    },
  });
  // Nothing is left to do when it is removed while it is disabled, but the table.
  check(
    off,
    { model: [team] },
    {
      postgres: { contract: [[`forget ${table}`], [`drop-table ${table}`, `DROP TABLE "${table}"`]] },
      mariadb: { contract: [[`forget ${table}`], [`drop-table ${table}`, `DROP TABLE \`${table}\``]] },
    },
  );
});
