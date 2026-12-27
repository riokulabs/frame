// Who is signed in (RFC 45 rules 20 and 27 to 29). The table has only the hash of the secret in the cookie.
import { hashOf } from "@unpublished/schema";
import { checkSecret, onBoth, placesFor, type Send } from "./send.ts";

// In hours, because a day has 23 or 25 in some time zones.
const add = {
  postgres:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) VALUES ($1, $2, now(), now() + interval '720 hours')",
  mariadb:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) " +
    "VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) + INTERVAL 720 HOUR)",
};
// Whoever signed in lately proves with it who they are. Only the clock of the database counts, for both times.
const findIn = (hashes: string) => ({
  postgres: onBoth(
    `SELECT hash, user_id, made_at >= now() - interval '10 minutes' AS proven FROM sys_sign_in WHERE hash IN (${hashes}) AND ends_at > now()`,
  ).postgres,
  mariadb:
    "SELECT hash, user_id, made_at >= UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE AS proven " +
    `FROM sys_sign_in WHERE hash IN (${hashes}) AND ends_at > UTC_TIMESTAMP(3)`,
});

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
  send: Send,
  secrets: readonly string[],
): Promise<readonly (FoundSignIn | undefined)[]> {
  if (secrets.length === 0) {
    return [];
  }
  const hashes = secrets.map(hashOf);
  const rows = await send(findIn(placesFor(hashes)), hashes);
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
