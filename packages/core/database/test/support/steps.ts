// Models of a ticket for the steps of a migration, and the text of each step on both engines.
import assert from "node:assert/strict";
import type { Collection, Field, HiddenField, IndexPart } from "@unpublished/schema";
import { compareModels, type Migration, storedNames } from "../../src/plan/plan.ts";
import { type Step, stepsOf } from "../../src/run/steps.ts";
import { app, collection, csat, modelOf } from "../fixtures/helpdesk-model.ts";

export type Engine = "postgres" | "mariadb";
export interface State {
  readonly model: Collection[];
  readonly hidden?: Collection[];
  readonly hiddenFields?: HiddenField[];
}
interface Expected {
  readonly expand?: string[][];
  readonly contract?: string[][];
}

export const loose = { required: false, unique: false } as const;
export const due: Field = { ...app("fld_due"), name: "dueAt", type: "datetime", ...loose };
export const code: Field = { ...app("fld_code"), name: "code", type: "string", max: 9, ...loose };
export const price: Field = { ...app("fld_price"), name: "price", type: "money", required: false };
export const link: Field = {
  ...{ ...app("fld_team"), name: "team", type: "relation", target: app("col_team"), global: false },
  ...{ onDelete: "restrict", ...loose },
};
export const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
};
export const change = (field: Field, settings: object) => ({ ...field, ...settings }) as Field;
export const team = collection(app("col_team"), "team", []);
export const ticket = (fields: Field[], indexes: IndexPart[][] = []) =>
  collection(app("col_ticket"), "ticket", fields, { indexes });
export const survey = (...fields: Field[]) => collection(csat("col_survey"), "csat.survey", fields);
export const surveyLink = change(link, csat("fld_link"));
export const having = (...fields: Field[]): State => ({ model: [team, ticket(fields)] });
export const byCode = [{ field: app("fld_code") }];
export const byTeamAndCode = [{ field: app("fld_team") }, { field: app("fld_code") }];

const storedOf = ({ model, hidden = [], hiddenFields = [] }: State) => ({
  ...{ model: modelOf(...model), hidden, hiddenFields },
});

/** As planning writes it. `fill` stands where a person would write it. */
export function migrationOf(before: State, after: State, fill?: unknown): Migration {
  const isOff = after.hidden !== undefined || after.hiddenFields !== undefined;
  const enabled = new Set(isOff ? [] : ["csat"]);
  const model = modelOf(...after.model);
  const compared = compareModels(storedOf(before), model, enabled);
  assert.ok(compared.ok, JSON.stringify(compared));
  const changes = compared.changes.map((one) =>
    fill !== undefined && one.change === "require" ? ({ ...one, fill } as Migration["changes"][number]) : one,
  );
  const { hidden, hiddenFields = [] } = compared;
  return { format: 1, after: null, changes, adopted: [], packages: {}, model, hidden, hiddenFields };
}

export function stepsFor(engine: Engine, before: State, migration: Migration, past: Migration[] = []) {
  const from = storedOf(before);
  const names = storedNames({ finished: [...past, from, migration].map((one) => ({ migration: one })) });
  const steps = stepsOf(engine, from, migration, names);
  assert.ok(steps.ok, JSON.stringify(steps));
  return steps;
}

/** The hash of a name is tested where the names are made, and once below. */
export const asText = (step: Step): string[] => {
  const value = step.kind === "fill" ? [step.task.value] : [];
  const lines = "sql" in step ? [step.sql].flat() : value;
  return [step.name, ...lines].map((line) =>
    String(line).replace(/(sys_(?:pk|uq|ix|fk|ck)_\w+)_[0-9a-f]{10}\b/g, "$1"),
  );
};

export function check(before: State, after: State, expected: Record<Engine, Expected>, fill?: unknown) {
  const migration = migrationOf(before, after, fill);
  for (const engine of ["postgres", "mariadb"] as const) {
    const { expand, contract } = stepsFor(engine, before, migration);
    assert.deepEqual(
      { expand: expand.map(asText), contract: contract.map(asText) },
      { expand: [], contract: [], ...expected[engine] },
      engine,
    );
  }
}

export const foreignKey = (table: string, column: string) => ({
  postgres: [
    `add-foreign-key sys_fk_${table}`,
    `ALTER TABLE "${table}" ADD CONSTRAINT "sys_fk_${table}" FOREIGN KEY ("workspace_id", "${column}") ` +
      `REFERENCES "team" ("workspace_id", "id") ON DELETE RESTRICT NOT VALID`,
    `ALTER TABLE "${table}" VALIDATE CONSTRAINT "sys_fk_${table}"`,
  ],
  mariadb: [
    `add-foreign-key sys_fk_${table}`,
    "SET SESSION foreign_key_checks=0",
    `ALTER TABLE \`${table}\` ADD CONSTRAINT \`sys_fk_${table}\` FOREIGN KEY (\`workspace_id\`, \`${column}\`) ` +
      "REFERENCES `team` (`workspace_id`, `id`) ON DELETE RESTRICT, ALGORITHM=NOCOPY, LOCK=NONE",
  ],
});
export const noForeignKey = (table: string) => ({
  postgres: [`drop-foreign-key sys_fk_${table}`, `ALTER TABLE "${table}" DROP CONSTRAINT "sys_fk_${table}"`],
  mariadb: [
    `drop-foreign-key sys_fk_${table}`,
    `ALTER TABLE \`${table}\` DROP FOREIGN KEY \`sys_fk_${table}\`, ALGORITHM=INSTANT`,
  ],
});
export const teamIndex = {
  postgres: [
    "add-index sys_ix_ticket",
    'CREATE INDEX CONCURRENTLY "sys_ix_ticket" ON "ticket" ("workspace_id", "team_id" NULLS FIRST, "id")',
  ],
  mariadb: [
    "add-index sys_ix_ticket",
    "CREATE INDEX `sys_ix_ticket` ON `ticket` (`workspace_id`, `team_id`, `id`) ALGORITHM=NOCOPY LOCK=NONE",
  ],
};
export const noIndex = {
  postgres: ["drop-index sys_ix_ticket", 'DROP INDEX CONCURRENTLY "sys_ix_ticket"'],
  mariadb: ["drop-index sys_ix_ticket", "ALTER TABLE `ticket` DROP INDEX `sys_ix_ticket`, ALGORITHM=NOCOPY, LOCK=NONE"],
};
export const noUnique = {
  postgres: ["drop-index sys_uq_ticket", 'ALTER TABLE "ticket" DROP CONSTRAINT "sys_uq_ticket"'],
  mariadb: ["drop-index sys_uq_ticket", "ALTER TABLE `ticket` DROP INDEX `sys_uq_ticket`, ALGORITHM=NOCOPY, LOCK=NONE"],
};
export const findRepeated = {
  postgres: (column: string) => [
    "find-repeated sys_uq_ticket",
    `SELECT r."workspace_id", r."id" FROM "ticket" AS r JOIN (SELECT "workspace_id", "${column}" FROM "ticket" ` +
      `WHERE "${column}" IS NOT NULL GROUP BY "workspace_id", "${column}" HAVING count(*) > 1) AS d ` +
      `ON r."workspace_id" = d."workspace_id" AND r."${column}" = d."${column}"`,
  ],
  mariadb: (column: string) => [
    "find-repeated sys_uq_ticket",
    `SELECT r.\`workspace_id\`, r.\`id\` FROM \`ticket\` AS r JOIN (SELECT \`workspace_id\`, \`${column}\` FROM \`ticket\` ` +
      `WHERE \`${column}\` IS NOT NULL GROUP BY \`workspace_id\`, \`${column}\` HAVING count(*) > 1) AS d ` +
      `ON r.\`workspace_id\` = d.\`workspace_id\` AND r.\`${column}\` = d.\`${column}\``,
  ],
};
export const addUnique = {
  postgres: (column: string) => [
    "add-index sys_uq_ticket",
    `CREATE UNIQUE INDEX CONCURRENTLY "sys_uq_ticket" ON "ticket" ("workspace_id", "${column}")`,
    'ALTER TABLE "ticket" ADD CONSTRAINT "sys_uq_ticket" UNIQUE USING INDEX "sys_uq_ticket"',
  ],
  mariadb: (column: string) => [
    "add-index sys_uq_ticket",
    `CREATE UNIQUE INDEX \`sys_uq_ticket\` ON \`ticket\` (\`workspace_id\`, \`${column}\`) ALGORITHM=NOCOPY LOCK=NONE`,
  ],
};
export const findEmpty = {
  postgres: (column: string) => [
    `find-empty ticket.${column}`,
    `SELECT r."workspace_id", r."id" FROM "ticket" AS r WHERE r."${column}" IS NULL`,
  ],
  mariadb: (column: string) => [
    `find-empty ticket.${column}`,
    `SELECT r.\`workspace_id\`, r.\`id\` FROM \`ticket\` AS r WHERE r.\`${column}\` IS NULL`,
  ],
};
export const setRequired = {
  postgres: (column: string) => [
    `require ticket.${column}`,
    `ALTER TABLE "ticket" ADD CONSTRAINT "sys_ck_ticket" CHECK ("${column}" IS NOT NULL) NOT VALID`,
    'ALTER TABLE "ticket" VALIDATE CONSTRAINT "sys_ck_ticket"',
    `ALTER TABLE "ticket" ALTER COLUMN "${column}" SET NOT NULL`,
    'ALTER TABLE "ticket" DROP CONSTRAINT "sys_ck_ticket"',
  ],
  mariadb: (column: string, type: string) => [
    `require ticket.${column}`,
    `ALTER TABLE \`ticket\` MODIFY COLUMN \`${column}\` ${type}, ALGORITHM=INPLACE, LOCK=NONE`,
  ],
};
export const text9 = "varchar(512) COLLATE utf8mb4_nopad_bin";

export const columnsOfAll = (mark: string, moment: string) =>
  [
    ...["workspace_id uuid NOT NULL", "id uuid NOT NULL", "version bigint NOT NULL", "edit_version bigint NOT NULL"],
    ...[`created_at ${moment} NOT NULL`, "created_by uuid", `updated_at ${moment} NOT NULL`, "updated_by uuid"],
  ].map((line) => `  ${line.replace(/^\w+/, `${mark}$&${mark}`)},\n`);

export const addColumn = {
  postgres: (column: string, type: string) => [
    `add-column ticket.${column}`,
    `ALTER TABLE "ticket" ADD COLUMN "${column}" ${type}`,
  ],
  mariadb: (column: string, type: string) => [
    `add-column ticket.${column}`,
    `ALTER TABLE \`ticket\` ADD COLUMN \`${column}\` ${type}, ALGORITHM=INSTANT`,
  ],
};
export const setDefault = {
  postgres: (column: string, what: string) => [
    `set-default ticket.${column}`,
    `ALTER TABLE "ticket" ALTER COLUMN "${column}" ${what}`,
  ],
  mariadb: (column: string, what: string) => [
    `set-default ticket.${column}`,
    `ALTER TABLE \`ticket\` ALTER COLUMN \`${column}\` ${what}, ALGORITHM=INSTANT`,
  ],
};

export const allowEmpty = {
  postgres: (column: string, more = "") => [
    `allow-empty ticket.${column}`,
    `ALTER TABLE "ticket" ALTER COLUMN "${column}" DROP NOT NULL${more}`,
  ],
  mariadb: (column: string, type: string) => [
    `allow-empty ticket.${column}`,
    `ALTER TABLE \`ticket\` MODIFY COLUMN \`${column}\` ${type}, ALGORITHM=INPLACE, LOCK=NONE`,
  ],
};
export const noDefault = (column: string) => `, ALTER COLUMN "${column}" DROP DEFAULT`;
