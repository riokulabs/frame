// The people who can sign in, and the hashes of their passwords (RFC 45).
import { randomUUIDv7 } from "node:crypto";
import { onBoth, realm, type Send } from "./send.ts";

export interface FoundUser {
  readonly id: string;
  /** As the provider wrote it. Absent: this user has no password. */
  readonly passwordHash?: string;
}

const find = onBoth(
  "SELECT u.id AS id, p.hash AS hash FROM sys_user u LEFT JOIN sys_user_password p ON p.user_id = u.id " +
    "WHERE u.realm = ? AND u.address = ?",
);
const lock = onBoth("SELECT hash FROM sys_user_password WHERE user_id = ? FOR UPDATE");
// A taken address fails here. To leave the row out instead, MariaDB would need the right to change a user (rule 39).
const add = {
  postgres: "INSERT INTO sys_user (id, realm, address, made_at) VALUES ($1, $2, $3, now())",
  mariadb: "INSERT INTO sys_user (id, realm, address, made_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3))",
};
const setHash = {
  postgres:
    "INSERT INTO sys_user_password (user_id, hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET hash = excluded.hash",
  mariadb: "INSERT INTO sys_user_password (user_id, hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE hash = VALUES(hash)",
};

export async function userByAddress(send: Send, address: string): Promise<FoundUser | undefined> {
  const [row] = await send(find, [realm, address]);
  if (row === undefined) {
    return undefined;
  }
  return { id: String(row.id), ...(row.hash !== null && { passwordHash: String(row.hash) }) };
}

export async function addUser(send: Send, address: string): Promise<string> {
  const id = randomUUIDv7();
  await send(add, [id, realm, address]);
  return id;
}

export async function setPassword(send: Send, user: string, hash: string): Promise<void> {
  await send(setHash, [user, hash]);
}

export async function lockPassword(send: Send, user: string): Promise<string | undefined> {
  const [row] = await send(lock, [user]);
  return row && String(row.hash);
}
