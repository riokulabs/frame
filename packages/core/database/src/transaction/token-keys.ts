// The keys for the seals of tokens and sign-ins, as they stand in their table. It belongs to no workspace, so a session has
// a question of its own for it.
import type { Answer, Engine } from "../connect/connect.ts";

export interface TokenKeyRow {
  readonly id: string;
  /** 32 bytes as text. It may be damaged. */
  readonly key: string;
  /** It can seal something new: every server has read it, or it is the first one, and no server can know an older one. */
  readonly canSeal: boolean;
}

/** The newest first, and without those that have ended. The time is that of the database, the same for all servers. */
const statementWith = (now: string, minuteAgo: string, key: string) => `SELECT k.id, k.${key} AS key_text,
    CASE WHEN k.made_at <= ${minuteAgo} OR NOT EXISTS (SELECT 1 FROM sys_token_key a WHERE a.made_at < k.made_at)
      THEN 'yes' ELSE 'no' END AS can_seal
  FROM sys_token_key k WHERE k.ends_at IS NULL OR k.ends_at > ${now} ORDER BY k.made_at DESC, k.id DESC`;
export const tokenKeyStatements: Readonly<Record<Engine, string>> = {
  postgres: statementWith("clock_timestamp()", "clock_timestamp() - interval '60 seconds'", '"key"'),
  mariadb: statementWith("UTC_TIMESTAMP(3)", "UTC_TIMESTAMP(3) - INTERVAL 60 SECOND", "`key`"),
};

export const tokenKeysFrom = ({ rows }: Pick<Answer, "rows">): readonly TokenKeyRow[] =>
  rows.map((row) => ({ id: String(row["id"]), key: String(row["key_text"]), canSeal: row["can_seal"] === "yes" }));
