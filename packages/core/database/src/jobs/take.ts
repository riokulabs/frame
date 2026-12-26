// Which workspace is next, and taking its jobs (RFC 43 rules 24 and 25).
import { randomUUID } from "node:crypto";
import type { Json } from "@unpublished/contracts";
import type { Answer } from "../connect/connect.ts";
import { fromDriver } from "../transaction/transaction.ts";
import { changeRows, type Table } from "./send.ts";

/** How long a process has a job before it has to say that it still runs. */
export const heldMs = 60_000;
const mostInOneTurn = 4;
/** Of `input` and `asker`. A higher one comes from a newer release. */
export const knownForm = 1;
/** Before every other ID. */
const first = "00000000-0000-0000-0000-000000000000";

/** A job that a process has. The token says which try this is, so whoever comes too late changes nothing. */
export interface HeldJob {
  readonly workspaceId: string;
  readonly id: string;
  readonly token: string;
}

export interface TakenJob extends HeldJob {
  readonly name: string;
  readonly input: Json;
  readonly asker: Json;
  /** The secret of the token that asked. */
  readonly secret?: string;
  readonly request: string;
  /** How often each name was on the way to it. Absent if no other job started it. */
  readonly chain?: Json;
  /** How many jobs may follow from the request. Absent if none in its chain stated a number. */
  readonly upTo?: number;
  /** Counts from 1. */
  readonly try: number;
  /** How long ago the job was due for the first time, by the clock of the database. */
  readonly sinceDueMs: number;
}

export async function nextWorkspace({ send, words }: Table, after: string): Promise<string | undefined> {
  // One question for each step: asked for all workspaces at once, MariaDB reads every waiting job.
  const behind = async (workspace: string) => {
    const { rows } = await send(
      `SELECT workspace_id FROM sys_job ${words.byWorkspace} WHERE state = 'waiting' AND workspace_id > ? ` +
        "ORDER BY state, workspace_id, at, id LIMIT 1",
      [workspace],
    );
    return rows[0] && String(rows[0].workspace_id);
  };
  return (await behind(after)) ?? (await behind(first));
}

/** What another process has locked is passed over, so two never take the same one. */
export async function takeJobs(table: Table, workspaceId: string, most: number): Promise<TakenJob[]> {
  const { send, words } = table;
  const { rows } = await send(
    `SELECT id, name, input, asker, secret, request, chain, up_to, try, form, ${words.since("first_due")} AS since ` +
      `FROM sys_job ${words.byWorkspace} WHERE state = 'waiting' AND workspace_id = ? ` +
      "ORDER BY at, id LIMIT ? FOR UPDATE SKIP LOCKED",
    [workspaceId, Math.min(most, mostInOneTurn)],
  );
  // One token for the turn is enough: a job that is taken again gets the token of another turn.
  const token = randomUUID();
  const found = rows.map((row) => ({ job: jobOf(row, workspaceId, token), form: whole(row.form) }));
  const known = found.filter(({ form }) => form <= knownForm).map(({ job }) => job);
  const unknown = found.filter(({ form }) => form > knownForm).map(({ job }) => job);
  await changeRows(table, known, `state = 'running', token = ?, at = ${words.later}, try = try + 1`, [token, heldMs]);
  await changeRows(table, unknown, `state = 'parked', at = ${words.now}`);
  return known;
}

const whole = (value: unknown) => Number(fromDriver("integer", value));

function jobOf(row: Answer["rows"][number], workspaceId: string, token: string): TakenJob {
  const [secret, chain, upTo] = [fromDriver("id", row.secret), fromDriver("json", row.chain), row.up_to ?? null];
  return {
    ...{ workspaceId, id: String(row.id), token, name: String(row.name) },
    ...{ input: fromDriver("json", row.input), asker: fromDriver("json", row.asker) },
    ...(secret === null ? {} : { secret }),
    ...(chain === null ? {} : { chain }),
    ...(upTo === null ? {} : { upTo: whole(upTo) }),
    ...{ request: String(row.request), try: whole(row.try) + 1, sinceDueMs: whole(row.since) },
  };
}
