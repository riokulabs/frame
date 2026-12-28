// Two forms that only the tests have, as later versions would bring them. No real table or column begins with `trial`.
import type { Form, KnownForms } from "../../src/run/forms.ts";

const short = { postgres: 'varchar(40) COLLATE "C"', mariadb: "varchar(40) COLLATE utf8mb4_nopad_bin" };
const both = (sql: string) => ({ postgres: sql, mariadb: sql });

const note = {
  postgres: `CREATE TABLE sys_trial_note (text ${short.postgres})`,
  mariadb: `CREATE TABLE sys_trial_note (text ${short.mariadb})`,
};

const second: Form = {
  ...{ form: 2, version: "2.0.0" },
  expand: [
    { kind: "column", table: "sys_job", name: "trial_word", type: short },
    { kind: "column", table: "sys_member", name: "trial_label", type: short },
    {
      kind: "fill",
      table: "sys_member",
      column: "trial_label",
      value: both("CONCAT('a ', kind)"),
      by: ["workspace_id", "id"],
      neverChanges: true,
    },
    { kind: "index", table: "sys_member", name: "sys_ix_member_trial", on: ["workspace_id", "trial_label"] },
    { kind: "column", table: "sys_user", isOfList: true, name: "trial_nick", type: short, standard: both("'nobody'") },
    // The next form takes it away again, so a version that has that one knows nothing of it.
    { kind: "table", table: "sys_trial_note", isOfList: true, as: note, rights: ["SELECT", "INSERT"] },
  ],
  contract: [{ kind: "required", table: "sys_member", column: "trial_label", type: short }],
};
const third: Form = {
  ...{ form: 3, version: "2.1.0" },
  expand: [{ kind: "column", table: "sys_member", name: "trial_shade", type: short, standard: both("'grey'") }],
  contract: [
    { kind: "remove", table: "sys_job", column: { name: "trial_word" }, loses: "nothing" },
    { kind: "remove", table: "sys_trial_note", isOfList: true, loses: "nothing" },
  ],
};
export const laterForms: KnownForms = { own: 3, forms: [second, third], reaches: { form: 1, version: "1.4.0" } };

/** The same, written out, for a database that never ran a form. */
export const byHand = {
  postgres: [
    `ALTER TABLE sys_job ADD COLUMN trial_word ${short.postgres}`,
    `ALTER TABLE sys_member ADD COLUMN trial_label ${short.postgres}, ADD COLUMN trial_shade ${short.postgres} DEFAULT 'grey'`,
    "CREATE INDEX sys_ix_member_trial ON sys_member (workspace_id, trial_label)",
    `ALTER TABLE sys_user ADD COLUMN trial_nick ${short.postgres} DEFAULT 'nobody'`,
    note.postgres,
  ],
  mariadb: [
    `ALTER TABLE sys_job ADD COLUMN trial_word ${short.mariadb}`,
    `ALTER TABLE sys_member ADD COLUMN trial_label ${short.mariadb}, ADD COLUMN trial_shade ${short.mariadb} DEFAULT 'grey'`,
    "CREATE INDEX sys_ix_member_trial ON sys_member (workspace_id, trial_label)",
    `ALTER TABLE sys_user ADD COLUMN trial_nick ${short.mariadb} DEFAULT 'nobody'`,
    note.mariadb,
  ],
};
