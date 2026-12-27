// Looking up the secret of a token (RFC 39 rules 6 and 7).
import { onBoth, placesFor, sendTo } from "../accounts/accounts.ts";
import { type Database, poolOf } from "../connect/connect.ts";
import { inTransaction } from "../transaction/transaction.ts";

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

/** One statement, so no change can come between its parts. The clock is that of the database, the same for all servers. */
const statementWith = (
  now: string,
  secrets: string,
) => `SELECT s.id AS secret, s.hash AS hash, t.id AS token, t.member_id AS member, t.scope AS scope,
  CASE WHEN m.state = 'active' THEN 'yes' ELSE 'no' END AS active,
  CASE WHEN t.stopped_at IS NULL AND t.ends_at > ${now} AND (s.ends_at IS NULL OR s.ends_at > ${now})
    THEN 'yes' ELSE 'no' END AS counts
FROM sys_token_secret s
JOIN sys_token t ON t.workspace_id = s.workspace_id AND t.id = s.token_id
JOIN sys_member m ON m.workspace_id = t.workspace_id AND m.id = t.member_id
WHERE s.workspace_id = ? AND s.id IN (${secrets})`;
const findIn = (secrets: string) => ({
  postgres: onBoth(statementWith("now()", secrets)).postgres,
  mariadb: onBoth(statementWith("UTC_TIMESTAMP(3)", secrets)).mariadb,
});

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
  const { engine } = database;
  const rows = await inTransaction(engine, poolOf(database), "read", (query, work) =>
    sendTo(engine, query, work)(findIn(placesFor(secrets)), [workspaceId, ...secrets]),
  );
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
