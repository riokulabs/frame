// Looking up the secret of a token (RFC 39 rules 6 and 7).
import { placesFor } from "../accounts/accounts.ts";
import { type Database, poolOf } from "../connect/connect.ts";
import { lookUp } from "../transaction/transaction.ts";

export interface FoundToken {
  readonly token: string;
  readonly member: string;
  readonly scope: string;
  /** Of the whole secret. Whoever asks has to compare it: they gave only a part. */
  readonly hash: string;
  readonly isMemberActive: boolean;
  /** Neither the token nor this secret has ended, and nobody stopped the token. */
  readonly counts: boolean;
}

/**
 * One statement, so no change can come between its parts. The clock is that of the database, the same for all servers. On PostgreSQL,
 * each table, function, type and comparison says its schema: another program can have left a `search_path` with others of these names. The
 * workspace stands in a question of its own there, or a new one with many members would not be found by the key (RFC 16 rule 117).
 */
const inPostgres = (
  own: string,
  isOne: boolean,
) => `SELECT s.id AS secret, s.hash AS hash, t.id AS token, t.member_id AS member, t.scope AS scope,
  CASE WHEN m.state OPERATOR(pg_catalog.=) 'active' THEN 'yes' ELSE 'no' END AS active,
  CASE WHEN t.stopped_at IS NULL AND t.ends_at OPERATOR(pg_catalog.>) pg_catalog.now()
    AND (s.ends_at IS NULL OR s.ends_at OPERATOR(pg_catalog.>) pg_catalog.now()) THEN 'yes' ELSE 'no' END AS counts
FROM ${own}.sys_token_secret s
JOIN ${own}.sys_token t ON t.workspace_id OPERATOR(pg_catalog.=) s.workspace_id AND t.id OPERATOR(pg_catalog.=) s.token_id
JOIN ${own}.sys_member m ON m.workspace_id OPERATOR(pg_catalog.=) t.workspace_id AND m.id OPERATOR(pg_catalog.=) t.member_id
WHERE s.workspace_id OPERATOR(pg_catalog.=) (SELECT $1::pg_catalog.uuid) AND s.id OPERATOR(pg_catalog.=) ${isOne ? "$2::pg_catalog.uuid" : "ANY ($2::pg_catalog.uuid[])"}`;
const inMariadb = (
  own: string,
  secrets: string,
) => `SELECT s.id AS secret, s.hash AS hash, t.id AS token, t.member_id AS member,
  t.scope AS scope, CASE WHEN m.state = 'active' THEN 'yes' ELSE 'no' END AS active,
  CASE WHEN t.stopped_at IS NULL AND t.ends_at > UTC_TIMESTAMP(3) AND (s.ends_at IS NULL OR s.ends_at > UTC_TIMESTAMP(3))
    THEN 'yes' ELSE 'no' END AS counts
FROM ${own}.sys_token_secret s
JOIN ${own}.sys_token t ON t.workspace_id = s.workspace_id AND t.id = s.token_id
JOIN ${own}.sys_member m ON m.workspace_id = t.workspace_id AND m.id = t.member_id
WHERE s.workspace_id = ? AND s.id IN (${secrets})`;

/**
 * By the ID of each secret, which is not its text: 200 at most, because it is one statement. One that is not there has none.
 * `database` is that of the workspace. One that is away is an error, and never an empty answer.
 */
export async function findTokens(
  database: Database,
  workspaceId: string,
  secrets: readonly string[],
): Promise<ReadonlyMap<string, FoundToken>> {
  if (secrets.length === 0) {
    return new Map();
  }
  const isOne = secrets.length === 1;
  const rows = await lookUp(database.engine, poolOf(database), {
    kind: "token",
    key: "secret",
    isOne,
    statement: { postgres: (own) => inPostgres(own, isOne), mariadb: (own) => inMariadb(own, placesFor(secrets)) },
    values: { postgres: [workspaceId, isOne ? secrets[0] : secrets], mariadb: [workspaceId, ...secrets] },
  });
  return new Map(
    rows.map((row) => [
      String(row.secret),
      {
        ...{ token: String(row.token), member: String(row.member), scope: String(row.scope), hash: String(row.hash) },
        ...{ isMemberActive: row.active === "yes", counts: row.counts === "yes" },
      },
    ]),
  );
}
