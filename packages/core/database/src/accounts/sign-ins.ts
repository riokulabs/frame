// Who is signed in (RFC 45 rules 20 and 27 to 29). The table has only the hash of the secret in the cookie.
import { hashOf } from "@unpublished/schema";
import type { Answer } from "../connect/connect.ts";
import type { Look } from "../transaction/transaction.ts";
import { checkSecret, onBoth, placesFor, type Send } from "./send.ts";

// In hours, because a day has 23 or 25 in some time zones.
const add = {
  postgres:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) VALUES ($1, $2, now(), now() + interval '720 hours')",
  mariadb:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) " +
    "VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) + INTERVAL 720 HOUR)",
};
// Whoever signed in lately proves with it who they are. Only the clock of the database counts, for both times. On PostgreSQL, all says
// its schema, as in the look at a token.
const inPostgres = (own: string, isOne: boolean) => `SELECT hash, user_id,
  made_at OPERATOR(pg_catalog.>=) (pg_catalog.now() OPERATOR(pg_catalog.-) '10 minutes'::pg_catalog.interval) AS proven
FROM ${own}.sys_sign_in
WHERE hash OPERATOR(pg_catalog.=) ${isOne ? "$1::pg_catalog.text" : "ANY ($1::pg_catalog.text[])"} AND ends_at OPERATOR(pg_catalog.>) pg_catalog.now()`;
const inMariadb = (own: string, hashes: string) =>
  "SELECT hash, user_id, made_at >= UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE AS proven " +
  `FROM ${own}.sys_sign_in WHERE hash IN (${hashes}) AND ends_at > UTC_TIMESTAMP(3)`;

export interface FoundSignIn {
  readonly user: string;
  /** It was made within the last 10 minutes. */
  readonly proven: boolean;
}
const remove = onBoth("DELETE FROM sys_sign_in WHERE hash = ? RETURNING user_id");
const removeAll = onBoth("DELETE FROM sys_sign_in WHERE user_id = ?");

export async function addSignIn(send: Send, user: string, secret: string): Promise<void> {
  checkSecret(secret);
  await send(add, [hashOf(secret), user]);
}

/**
 * In the order of the secrets, 200 at most: it is one statement. It only reads, so using a sign-in does not move its end
 * (rule 29).
 */
export async function findSignIns(
  look: (one: Look) => Promise<Answer["rows"]>,
  secrets: readonly string[],
): Promise<readonly (FoundSignIn | undefined)[]> {
  if (secrets.length === 0) {
    return [];
  }
  const hashes = secrets.map(hashOf);
  const isOne = hashes.length === 1;
  const rows = await look({
    kind: "sign-in",
    key: "hash",
    isOne,
    statement: { postgres: (own) => inPostgres(own, isOne), mariadb: (own) => inMariadb(own, placesFor(hashes)) },
    values: { postgres: isOne ? hashes : [hashes], mariadb: hashes },
  });
  const found = new Map(
    rows.map((row) => [String(row.hash), { user: String(row.user_id), proven: Number(row.proven) === 1 }]),
  );
  return hashes.map((hash) => found.get(hash));
}

/** Whether there was one. */
export async function removeSignIn(send: Send, secret: string): Promise<boolean> {
  return (await send(remove, [hashOf(secret)])).length > 0;
}

export async function removeSignInsOf(send: Send, user: string): Promise<void> {
  await send(removeAll, [user]);
}
