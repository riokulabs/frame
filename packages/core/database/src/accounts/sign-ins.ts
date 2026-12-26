// Who is signed in (RFC 45 rules 20 and 27 to 29). The table has only the hash of the secret in the cookie.
import { hashOf } from "@unpublished/schema";
import { checkSecret, onBoth, type Send } from "./send.ts";

// In hours, because a day has 23 or 25 in some time zones.
const add = {
  postgres:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) VALUES ($1, $2, now(), now() + interval '720 hours')",
  mariadb:
    "INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) " +
    "VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) + INTERVAL 720 HOUR)",
};
const find = {
  postgres: "SELECT user_id FROM sys_sign_in WHERE hash = $1 AND ends_at > now()",
  mariadb: "SELECT user_id FROM sys_sign_in WHERE hash = ? AND ends_at > UTC_TIMESTAMP(3)",
};
const remove = onBoth("DELETE FROM sys_sign_in WHERE hash = ? RETURNING user_id");
const removeAll = onBoth("DELETE FROM sys_sign_in WHERE user_id = ?");

export async function addSignIn(send: Send, user: string, secret: string): Promise<void> {
  checkSecret(secret);
  await send(add, [hashOf(secret), user]);
}

/** It only reads, so using a sign-in does not move its end (rule 29). */
export async function userOfSignIn(send: Send, secret: string): Promise<string | undefined> {
  const [row] = await send(find, [hashOf(secret)]);
  return row && String(row.user_id);
}

/** Whether there was one. */
export async function removeSignIn(send: Send, secret: string): Promise<boolean> {
  return (await send(remove, [hashOf(secret)])).length > 0;
}

export async function removeSignInsOf(send: Send, user: string): Promise<void> {
  await send(removeAll, [user]);
}
