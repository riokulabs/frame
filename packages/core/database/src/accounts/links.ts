// The links that prove an address (RFC 45 rules 7 to 10). A table has only the hash of one.
import { hashOf } from "@unpublished/schema";
import { checkSecret, realm, type Send } from "./send.ts";

/** What a link is for. */
export type LinkKind = "sign-up" | "new-password";

export interface FoundLink {
  readonly kind: LinkKind;
  readonly address: string;
}

/** How long one counts (rule 9, RFC 51 rule 16). In hours, because a day has 23 or 25 in some time zones. */
const hours: Readonly<Record<LinkKind, number>> = { "sign-up": 168, "new-password": 1 };

// One row for each address and kind, so the older link is gone (rule 8).
const put = (kind: LinkKind) => ({
  postgres:
    "INSERT INTO sys_link (realm, kind, address, hash, ends_at) VALUES ($1, $2, $3, $4, now() + " +
    `interval '${hours[kind]} hours') ` +
    "ON CONFLICT (realm, kind, address) DO UPDATE SET hash = excluded.hash, ends_at = excluded.ends_at",
  mariadb:
    "INSERT INTO sys_link (realm, kind, address, hash, ends_at) " +
    `VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3) + INTERVAL ${hours[kind]} HOUR) ` +
    "ON DUPLICATE KEY UPDATE hash = VALUES(hash), ends_at = VALUES(ends_at)",
});
const find = {
  postgres: "SELECT kind, address FROM sys_link WHERE hash = $1 AND ends_at > now()",
  mariadb: "SELECT kind, address FROM sys_link WHERE hash = ? AND ends_at > UTC_TIMESTAMP(3)",
};
const use = {
  postgres: "DELETE FROM sys_link WHERE hash = $1 AND ends_at > now() RETURNING kind, address",
  mariadb: "DELETE FROM sys_link WHERE hash = ? AND ends_at > UTC_TIMESTAMP(3) RETURNING kind, address",
};

export async function putLink(send: Send, { kind, address }: FoundLink, link: string): Promise<void> {
  checkSecret(link);
  await send(put(kind), [realm, kind, address, hashOf(link)]);
}

/** Only `putLink` writes a row, so there is no other kind in one. */
const first = ([row]: Awaited<ReturnType<Send>>): FoundLink | undefined =>
  row && { kind: row.kind as LinkKind, address: String(row.address) };

export const findLink = async (send: Send, link: string) => first(await send(find, [hashOf(link)]));

/** Of two at the same moment, the second waits for the first and then finds nothing (rule 10). */
export const useLink = async (send: Send, link: string) => first(await send(use, [hashOf(link)]));
