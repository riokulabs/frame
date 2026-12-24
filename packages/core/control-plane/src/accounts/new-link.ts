// Makes the link that somebody asked for with an address (RFC 45 rules 7, 8 and 12, RFC 51 rule 16).
import { randomBytes } from "node:crypto";
import type { Accounts as AccountTables, LinkKind } from "@unpublished/database";
import { addressOf, type Outcome, wrongAddress } from "./outcome.ts";

interface NewLink {
  readonly address: string;
  readonly link: string;
  readonly hasUser: boolean;
}

/**
 * The same is done with and without a user, so that it takes as long. Whoever calls this gives the link away only where
 * it may be used.
 */
export async function newLink(tables: AccountTables, kind: LinkKind, given: string): Promise<Outcome<NewLink>> {
  const address = addressOf(given);
  if (address === undefined) {
    return wrongAddress;
  }
  const link = randomBytes(32).toString("base64url");
  const user = await tables.transaction(async (rows) => {
    const found = await rows.userByAddress(address);
    await rows.putLink({ kind, address }, link);
    return found;
  });
  return { ok: true, address, link, hasUser: user !== undefined };
}
