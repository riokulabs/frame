// Two forms that only the tests have, as later versions would bring them.
import type { Form, KnownForms } from "../../src/run/forms.ts";

const short = { postgres: 'varchar(40) COLLATE "C"', mariadb: "varchar(40) COLLATE utf8mb4_nopad_bin" };
const both = (sql: string) => ({ postgres: sql, mariadb: sql });

const second: Form = {
  ...{ form: 2, version: "2.0.0" },
  expand: [
    { kind: "column", table: "sys_job", name: "reason", type: short },
    { kind: "column", table: "sys_member", name: "label", type: short },
    { kind: "fill", table: "sys_member", column: "label", value: both("CONCAT('a ', kind)") },
    { kind: "index", table: "sys_member", name: "sys_ix_member_label", on: ["workspace_id", "label"] },
    { kind: "column", table: "sys_user", name: "nick", type: short, standard: both("'nobody'") },
  ],
  contract: [{ kind: "required", table: "sys_member", column: "label" }],
};
const third: Form = {
  ...{ form: 3, version: "2.1.0" },
  expand: [{ kind: "column", table: "sys_member", name: "shade", type: short, standard: both("'grey'") }],
  contract: [{ kind: "remove", table: "sys_job", column: "reason" }],
};
export const laterForms: KnownForms = { own: 3, forms: [second, third], reaches: { form: 1, version: "1.4.0" } };

/** The same, written out, for a database that never ran a form. */
export const byHand = {
  postgres: [
    `ALTER TABLE sys_job ADD COLUMN reason ${short.postgres}`,
    `ALTER TABLE sys_member ADD COLUMN label ${short.postgres}, ADD COLUMN shade ${short.postgres} DEFAULT 'grey'`,
    "CREATE INDEX sys_ix_member_label ON sys_member (workspace_id, label)",
    `ALTER TABLE sys_user ADD COLUMN nick ${short.postgres} DEFAULT 'nobody'`,
  ],
  mariadb: [
    `ALTER TABLE sys_job ADD COLUMN reason ${short.mariadb}`,
    `ALTER TABLE sys_member ADD COLUMN label ${short.mariadb}, ADD COLUMN shade ${short.mariadb} DEFAULT 'grey'`,
    "CREATE INDEX sys_ix_member_label ON sys_member (workspace_id, label)",
    `ALTER TABLE sys_user ADD COLUMN nick ${short.mariadb} DEFAULT 'nobody'`,
  ],
};
