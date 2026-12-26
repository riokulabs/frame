// Walks through many rows by workspace and ID, 1,000 at a time.
import type { Engine } from "../connect/connect.ts";
import type { Walk } from "./carry-out.ts";
import type { Query } from "./journal.ts";

/** At most so many are passed on at once, all of one workspace. */
const mostAtOnce = 1000;

export interface Listed {
  /** The table, with a name of its own if `where` needs one. */
  readonly from: string;
  /** The columns, as `from` names them. */
  readonly workspace: string;
  readonly id: string;
  /** It may have one value, whose mark is `$1` on PostgreSQL. */
  readonly where?: { readonly text: string; readonly value?: string };
}
type Turn = Parameters<Walk>[0];
export type Page = { readonly workspaceId: string; readonly ids: readonly string[] };

/** Behind the last row of the page before, written so that the engine finds the place through the key. */
const behind = {
  postgres: ({ workspace, id }: Listed, first: number) => ({
    text: `(${workspace}, ${id}) > ($${first}, $${first + 1})`,
    values: (last: readonly [string, string]) => [...last],
  }),
  mariadb: ({ workspace, id }: Listed) => ({
    text: `(${workspace} > ? OR (${workspace} = ? AND ${id} > ?))`,
    values: ([last, lastId]: readonly [string, string]) => [last, last, lastId],
  }),
};

/** The next page begins behind the last one, whatever `each` did with its rows. So this comes to an end. */
export function walkPages(engine: Engine, listed: Listed, each: (page: Page, turn: Turn) => Promise<void>): Walk {
  const { from, workspace, id, where } = listed;
  const given = where?.value === undefined ? [] : [where.value];
  const { text, values } = behind[engine](listed, given.length + 1);
  const all = `SELECT ${workspace} AS workspace, ${id} AS id FROM ${from} WHERE ${where?.text ?? "1 = 1"}`;
  const order = `ORDER BY ${workspace}, ${id} LIMIT ${mostAtOnce}`;
  return async (turn, signal) => {
    let last: readonly [workspace: string, id: string] | undefined;
    for (let isEnd = false; !isEnd; ) {
      const { rows } = await turn((query) =>
        last === undefined
          ? query(`${all} ${order}`, given)
          : query(`${all} AND ${text} ${order}`, [...given, ...values(last)]),
      );
      const found = rows.map((row) => [String(row["workspace"]), String(row["id"])] as const);
      for (const [workspaceId, some] of Map.groupBy(found, ([one]) => one)) {
        signal?.throwIfAborted();
        // Reading a large table takes long, so this asks for the lease once more.
        await turn(async () => {});
        await each({ workspaceId, ids: some.map(([, one]) => one) }, turn);
      }
      last = found.at(-1);
      isEnd = found.length < mostAtOnce;
    }
  };
}

/** Each workspace that has a row in one of these tables, without reading all rows. */
export async function workspacesIn(turn: Turn, engine: Engine, tables: readonly string[]): Promise<readonly string[]> {
  const found = new Set<string>();
  const mark = engine === "postgres" ? "$1" : "?";
  const next = async (query: Query, table: string, last: string | undefined) => {
    const later = last === undefined ? "" : ` WHERE workspace_id > ${mark}`;
    const text = `SELECT workspace_id FROM ${table}${later} ORDER BY workspace_id LIMIT 1`;
    const [row] = (await query(text, last === undefined ? [] : [last])).rows;
    return row && String(row["workspace_id"]);
  };
  for (const table of tables) {
    let last: string | undefined;
    do {
      last = await turn((query) => next(query, table, last));
      if (last !== undefined) {
        found.add(last);
      }
    } while (last !== undefined);
  }
  return [...found].toSorted();
}
