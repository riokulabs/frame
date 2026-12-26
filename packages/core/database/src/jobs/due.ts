// What each process does every second for all workspaces: jobs whose time has come, and those of a process that is gone
// (RFC 43 rules 29 and 30). It gives and changes only the columns of these rules, never `input` or `asker` (rule 31).
import { fromDriver } from "../transaction/transaction.ts";
import { changeRows, type Table } from "./send.ts";

const mostAtOnce = 500;
/** So often in a row a process can lose a job. */
export const mostLost = 3;

/** One whose process said nothing for too long. */
export interface TakenBack {
  readonly workspaceId: string;
  readonly id: string;
  readonly name: string;
  readonly try: number;
  /** `failed`: it was the third in a row, so nobody tries it again. */
  readonly state: "waiting" | "failed";
}

const lockedByTime = ({ send, words }: Table, columns: string, state: "later" | "running") =>
  send(
    `SELECT workspace_id, id${columns} FROM sys_job ${words.byTime} WHERE state = '${state}' AND at <= ${words.now} ` +
      `ORDER BY at LIMIT ${mostAtOnce} FOR UPDATE SKIP LOCKED`,
    [],
  );

/** `at` stays, because it says since when the job is due. */
export async function wakeDue(table: Table): Promise<number> {
  const { rows } = await lockedByTime(table, "", "later");
  const due = rows.map(({ workspace_id, id }) => ({ workspaceId: String(workspace_id), id: String(id) }));
  await changeRows(table, due, "state = 'waiting'");
  return due.length;
}

export async function takeBack(table: Table): Promise<TakenBack[]> {
  const { rows } = await lockedByTime(table, ", name, try, lost", "running");
  const lost = rows.map(({ workspace_id, id, name, try: tries, lost: before }): TakenBack => {
    const isLast = Number(fromDriver("integer", before)) + 1 >= mostLost;
    return {
      ...{ workspaceId: String(workspace_id), id: String(id), name: String(name) },
      ...{ try: Number(fromDriver("integer", tries)), state: isLast ? "failed" : "waiting" },
    };
  });
  const both = `token = NULL, lost = lost + 1, at = ${table.words.now}`;
  const inState = (state: TakenBack["state"]) => lost.filter((job) => job.state === state);
  await changeRows(table, inState("waiting"), `state = 'waiting', ${both}`);
  await changeRows(table, inState("failed"), `state = 'failed', code = 'job.worker_lost', ${both}`);
  return lost;
}
