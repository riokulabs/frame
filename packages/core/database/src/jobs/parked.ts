// Jobs that wait for another release, because this one does not have their name or does not know how they are written. It gives
// and changes only the columns of these rules, never `input` or `asker`.
import { fromDriver } from "../transaction/transaction.ts";
import type { TakenBack } from "./due.ts";
import { changeRows, type Table } from "./send.ts";
import { knownForm } from "./take.ts";

const mostAtOnce = 500;
const dayMs = 86_400_000;
/** A release that was taken back can come again, so what only it can read waits longer. */
const [unknownForMs, newerForMs] = [dayMs, 30 * dayMs];

/** `at` stays, so they are not last in line. */
export async function wakeParked(table: Table, names: readonly string[]): Promise<number> {
  if (names.length === 0) {
    return 0;
  }
  const { send, words } = table;
  const { rows } = await send(
    `SELECT workspace_id, id FROM sys_job ${words.byTime} WHERE state = 'parked' AND form <= ${knownForm} ` +
      `AND name IN (${names.map(() => "?").join(", ")}) ORDER BY at LIMIT ${mostAtOnce} FOR UPDATE SKIP LOCKED`,
    names,
  );
  const known = rows.map(({ workspace_id, id }) => ({ workspaceId: String(workspace_id), id: String(id) }));
  await changeRows(table, known, "state = 'waiting'");
  return known.length;
}

/** In one order, so two processes that do this together do not wait for each other. */
export async function noteNames({ send, words, engine }: Table, names: readonly string[]): Promise<void> {
  if (names.length === 0) {
    return;
  }
  const again =
    engine === "postgres"
      ? "ON CONFLICT (name) DO UPDATE SET known = excluded.known"
      : "ON DUPLICATE KEY UPDATE known = VALUES(known)";
  const values = names.map(() => `(?, ${words.now})`).join(", ");
  await send(`INSERT INTO sys_job_name (name, known) VALUES ${values} ${again}`, [...names].sort());
}

export async function failParked(table: Table): Promise<TakenBack[]> {
  const { send, words } = table;
  const { rows } = await send(
    `SELECT workspace_id, id, name, try FROM sys_job ${words.byTime} WHERE state = 'parked' AND at <= ${words.later} AND (` +
      `NOT EXISTS (SELECT 1 FROM sys_job_name n WHERE n.name = sys_job.name AND n.known > ${words.later}) ` +
      `OR (form > ${knownForm} AND at <= ${words.later})) ORDER BY at LIMIT ${mostAtOnce} FOR UPDATE SKIP LOCKED`,
    [-unknownForMs, -unknownForMs, -newerForMs],
  );
  const over = rows.map(
    ({ workspace_id, id, name, try: tries }): TakenBack => ({
      ...{ workspaceId: String(workspace_id), id: String(id), name: String(name) },
      ...{ try: Number(fromDriver("integer", tries)), state: "failed" },
    }),
  );
  await changeRows(table, over, `state = 'failed', code = 'job.handler_missing', at = ${words.now}`);
  return over;
}
