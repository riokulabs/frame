// The rows of work at fixed times: how they are read, locked and written on both servers.
import type { Engine } from "../connect/connect.ts";
import type { Table } from "../jobs/jobs.ts";

/** What code says of one: its name, and its times with their zone as text. */
export interface PlannedSchedule {
  readonly name: string;
  readonly says: string;
}

/** Reads the text of a schedule. All moments are in milliseconds since 1970, and no clock is asked. */
export interface ScheduleTimes {
  /** The first `count` times after this moment. */
  after(says: string, moment: number, count: number): readonly number[];
  /** The first time after this moment. One of a day is not on the date of `latest` either, in the zone of the schedule. */
  firstAfter(says: string, moment: number, latest?: number): number;
}

export interface ScheduleRow extends PlannedSchedule {
  readonly workspaceId: string;
  readonly next: number;
  /** Since when the release that decides does not have it. Nothing is made of it then. */
  readonly goneAt?: number | undefined;
  /** The latest time that was due, whether a run stood for it or it was left out. */
  readonly latest?: number | undefined;
  /** The ID of the last run, for which times it stands, and when its code began. */
  readonly run?: string | undefined;
  readonly dueFirst?: number | undefined;
  readonly dueLast?: number | undefined;
  readonly began?: number | undefined;
  /** How many times were left out since that run was made. */
  readonly leftOut: number;
  /** Since when no run was done, if the one before the last had failed, and the code of that one. */
  readonly failedSince?: number | undefined;
  readonly failedCode?: string | undefined;
}

const moments = ["next", "gone_at", "latest", "due_first", "due_last", "began", "failed_since"] as const;
const names = ["workspace_id", "name", "says", ...moments, "run", "left_out", "failed_code"] as const;
/** One of them is a word of its own for MariaDB. */
const column = (engine: Engine, name: string) => (engine === "postgres" ? name : `\`${name}\``);

const inMs: Readonly<Record<Engine, (moment: string) => string>> = {
  postgres: (moment) => `CAST(EXTRACT(EPOCH FROM ${moment}) * 1000 AS bigint)`,
  mariadb: (moment) => `TIMESTAMPDIFF(MICROSECOND, '1970-01-01', ${moment}) DIV 1000`,
};

/** In milliseconds since 1970. */
export const momentIn = (engine: Engine, column: string) => inMs[engine](column);

export function momentText(engine: Engine, moment: number): string {
  const text = new Date(moment).toISOString();
  return engine === "postgres" ? text : text.replace("T", " ").replace("Z", "");
}

/** By the clock of the database, unless a test gave one of its own. */
export async function nowOf({ engine, send, words }: Table): Promise<number> {
  const { rows } = await send(`SELECT ${inMs[engine](words.now)} AS now`, []);
  return Number(rows[0]?.["now"]);
}

/** Each stays locked until the transaction ends. `rest` begins behind WHERE. */
export async function lockedRows(
  { engine, send }: Table,
  rest: string,
  values: readonly (string | number)[],
): Promise<ScheduleRow[]> {
  const own = (name: string) => column(engine, name);
  const columns = [
    ...["workspace_id", "name", "says", "run", "left_out", "failed_code"].map(own),
    ...moments.map((name) => `${inMs[engine](own(name))} AS ${own(name)}`),
  ];
  const { rows } = await send(`SELECT ${columns.join(", ")} FROM sys_schedule WHERE ${rest}`, values);
  return rows.map((row) => {
    const moment = (name: (typeof moments)[number]) => (row[name] === null ? undefined : Number(row[name]));
    return {
      ...{ workspaceId: String(row["workspace_id"]), name: String(row["name"]), says: String(row["says"]) },
      ...{ next: Number(row["next"]), goneAt: moment("gone_at"), latest: moment("latest") },
      ...{ dueFirst: moment("due_first"), dueLast: moment("due_last"), began: moment("began") },
      ...{ run: row["run"] === null ? undefined : String(row["run"]), leftOut: Number(row["left_out"]) },
      failedSince: moment("failed_since"),
      failedCode: row["failed_code"] === null ? undefined : String(row["failed_code"]),
    };
  });
}

/** For one statement. Both servers take 60,000 values, and a row has thirteen. */
const mostRows = 1_000;

/** `whole` replaces what is there, which has to be locked. `missing` leaves a row that is there as it is. */
export async function writeRows(
  { engine, send }: Table,
  rows: readonly ScheduleRow[],
  how: "whole" | "missing",
): Promise<void> {
  const others = names.slice(2).map((name) => column(engine, name));
  const replaced = {
    postgres: `ON CONFLICT (workspace_id, name) DO UPDATE SET ${others.map((name) => `${name} = excluded.${name}`).join(", ")}`,
    mariadb: `ON DUPLICATE KEY UPDATE ${others.map((name) => `${name} = VALUES(${name})`).join(", ")}`,
  };
  const kept = {
    postgres: "ON CONFLICT (workspace_id, name) DO NOTHING",
    mariadb: "ON DUPLICATE KEY UPDATE left_out = left_out",
  };
  const moment = (value: number | undefined) => (value === undefined ? undefined : momentText(engine, value));
  for (let from = 0; from < rows.length; from += mostRows) {
    const values: (string | number)[] = [];
    const place = (value: string | number | undefined) => {
      if (value === undefined) {
        return "NULL";
      }
      values.push(value);
      return "?";
    };
    const written = rows.slice(from, from + mostRows).map((row) => {
      const at = [row.next, row.goneAt, row.latest, row.dueFirst, row.dueLast, row.began, row.failedSince].map(moment);
      return `(${[row.workspaceId, row.name, row.says, ...at, row.run, row.leftOut, row.failedCode].map(place).join(", ")})`;
    });
    await send(
      `INSERT INTO sys_schedule (${names.map((name) => column(engine, name)).join(", ")}) VALUES ${written.join(", ")} ` +
        (how === "whole" ? replaced : kept)[engine],
      values,
    );
  }
}
