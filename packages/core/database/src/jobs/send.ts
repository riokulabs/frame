// How the functions of this folder reach the table of jobs, and the words in which the two servers differ.
import type { Answer, Engine, Line } from "../connect/connect.ts";
import { jobIndexes, quoted, schedulesByEnd, schedulesByTime } from "../tables/tables.ts";
import type { Work } from "../transaction/transaction.ts";

/** Each value stands as "?" in the text, on both servers. */
export interface Table {
  readonly engine: Engine;
  readonly send: (text: string, values: readonly (string | number)[]) => Promise<Answer>;
  readonly words: Words;
}

/**
 * On MariaDB each statement names its index: without it, the server may read every job, and wait for rows that are not
 * meant (RFC 16 rule 34).
 */
export interface Words {
  /** Always the time of the database (RFC 43 rule 23). */
  readonly now: string;
  /** So many milliseconds from now. */
  readonly later: string;
  /** Since then, in whole milliseconds. */
  readonly since: (column: string) => string;
  readonly byId: string;
  readonly byWorkspace: string;
  readonly byTime: string;
  /** Of the counts of requests. */
  readonly countsByTime: string;
  readonly schedulesByEnd: string;
  readonly schedulesByTime: string;
}

const named = (index: string) => `FORCE INDEX (${quoted("mariadb", index)})`;
const words: Readonly<Record<Engine, Words>> = {
  postgres: {
    now: "clock_timestamp()",
    later: "clock_timestamp() + ? * interval '1 millisecond'",
    since: (column) => `CAST(EXTRACT(EPOCH FROM clock_timestamp() - ${column}) * 1000 AS bigint)`,
    ...{ byId: "", byWorkspace: "", byTime: "", countsByTime: "", schedulesByEnd: "", schedulesByTime: "" },
  },
  mariadb: {
    now: "UTC_TIMESTAMP(3)",
    later: "UTC_TIMESTAMP(3) + INTERVAL ? * 1000 MICROSECOND",
    since: (column) => `TIMESTAMPDIFF(MICROSECOND, ${column}, UTC_TIMESTAMP(3)) DIV 1000`,
    byId: "FORCE INDEX (PRIMARY)",
    byWorkspace: named(jobIndexes.byWorkspace.name),
    byTime: named(jobIndexes.byTime.name),
    countsByTime: named(jobIndexes.countsByTime.name),
    schedulesByEnd: named(schedulesByEnd.name),
    schedulesByTime: named(schedulesByTime.name),
  },
};

/** The same moment for every statement, in place of the clock of the server. */
function wordsAt(engine: Engine, moment: Date): Words {
  const text = moment.toISOString().replace("T", " ").replace("Z", "");
  const now = engine === "postgres" ? `CAST('${text}+00' AS timestamptz)` : `CAST('${text}' AS datetime(3))`;
  const own = words[engine];
  const at = (part: string) => part.replaceAll(own.now, now);
  return { ...own, now, later: at(own.later), since: (column) => at(own.since(column)) };
}

/** After a failed statement, `work` lets none reach the server any more (RFC 16 rule 17). */
export const tableOf = (engine: Engine, query: Line["query"], work: Work, now?: () => Date): Table => ({
  engine,
  words: now === undefined ? words[engine] : wordsAt(engine, now()),
  send(text, values) {
    let place = 0;
    const own = engine === "postgres" ? text.replaceAll("?", () => `$${++place}`) : text;
    return work(() => query(own, values));
  },
});

/** Changes these rows, found by the primary key. */
export async function changeRows(
  { send, words: { byId } }: Table,
  rows: readonly { readonly workspaceId: string; readonly id: string }[],
  set: string,
  values: readonly (string | number)[] = [],
): Promise<void> {
  if (rows.length > 0) {
    const these = rows.map(() => "(workspace_id = ? AND id = ?)").join(" OR ");
    const ids = rows.flatMap(({ workspaceId, id }) => [workspaceId, id]);
    await send(`UPDATE sys_job ${byId} SET ${set} WHERE ${these}`, [...values, ...ids]);
  }
}
