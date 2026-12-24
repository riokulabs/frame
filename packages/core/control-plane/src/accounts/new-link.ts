// Makes the link that somebody asked for with an address (RFC 45 rules 7, 8 and 12, RFC 51 rule 16).
import { randomBytes } from "node:crypto";
import type { Accounts as AccountTables, LinkKind } from "@unpublished/database";

interface NewLink {
  readonly link: string;
  readonly hasUser: boolean;
}

/**
 * The same is done with and without a user, so that it takes as long. Whoever calls this gives the link away only where
 * it may be used. `address` is one of `addressOf`.
 */
export async function newLink(tables: AccountTables, kind: LinkKind, address: string): Promise<NewLink> {
  const link = randomBytes(32).toString("base64url");
  const user = await tables.transaction(async (rows) => {
    const found = await rows.userByAddress(address);
    await rows.putLink({ kind, address }, link);
    return found;
  });
  return { link, hasUser: user !== undefined };
}
