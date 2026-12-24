// Looking up the secret of a token (RFC 39 rules 6 and 7).
import { onBoth, sendTo } from "../accounts/accounts.ts";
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
const statementWith = (now: string) => `SELECT s.hash AS hash, t.id AS token, t.member_id AS member, t.scope AS scope,
  CASE WHEN m.state = 'active' THEN 'yes' ELSE 'no' END AS active,
  CASE WHEN t.stopped_at IS NULL AND t.ends_at > ${now} AND (s.ends_at IS NULL OR s.ends_at > ${now})
    THEN 'yes' ELSE 'no' END AS counts
FROM sys_token_secret s
JOIN sys_token t ON t.workspace_id = s.workspace_id AND t.id = s.token_id
JOIN sys_member m ON m.workspace_id = t.workspace_id AND m.id = t.member_id
WHERE s.workspace_id = ? AND s.id = ?`;
const find = {
  postgres: onBoth(statementWith("now()")).postgres,
  mariadb: onBoth(statementWith("UTC_TIMESTAMP(3)")).mariadb,
};

/**
 * `secret` is the ID of the secret, and not its text. `database` is that of the workspace. One that is away is an error,
 * and never `undefined`.
 */
export async function findToken(
  database: Database,
  workspaceId: string,
  secret: string,
): Promise<FoundToken | undefined> {
  const { engine } = database;
  const [row] = await inTransaction(engine, poolOf(database), "read", (query, work) =>
    sendTo(engine, query, work)(find, [workspaceId, secret]),
  );
  return (
    row && {
      ...{ token: String(row.token), member: String(row.member), scope: String(row.scope), hash: String(row.hash) },
      ...{ isMemberActive: row.active === "yes", counts: row.counts === "yes" },
    }
  );
}
