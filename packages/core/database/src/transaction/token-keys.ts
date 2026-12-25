// The keys for the seals of tokens and sign-ins, as they stand in their table. It belongs to no workspace, so a session has
// a question of its own for it.
import type { Answer, Engine } from "../connect/connect.ts";

export interface TokenKeyRow {
  readonly id: string;
  /** 32 bytes as text. It may be damaged. */
  readonly key: string;
  /** Every server has read it, so it can seal something new. */
  readonly canSeal: boolean;
}

/** The newest first, and without those that have ended. The time is that of the database, the same for all servers. */
const statementWith = (now: string, minuteAgo: string, key: string) => `SELECT id, ${key} AS key_text,
    CASE WHEN made_at <= ${minuteAgo} OR (SELECT count(*) FROM sys_token_key) = 1 THEN 'yes' ELSE 'no' END AS can_seal
  FROM sys_token_key WHERE ends_at IS NULL OR ends_at > ${now} ORDER BY made_at DESC, id DESC`;
export const tokenKeyStatements: Readonly<Record<Engine, string>> = {
  postgres: statementWith("clock_timestamp()", "clock_timestamp() - interval '60 seconds'", '"key"'),
  mariadb: statementWith("UTC_TIMESTAMP(3)", "UTC_TIMESTAMP(3) - INTERVAL 60 SECOND", "`key`"),
};

export const tokenKeysFrom = ({ rows }: Pick<Answer, "rows">): readonly TokenKeyRow[] =>
  rows.map((row) => ({ id: String(row["id"]), key: String(row["key_text"]), canSeal: row["can_seal"] === "yes" }));
