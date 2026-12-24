// The tokens of members (RFC 39). So far only their secrets, and the key of the app for them.
import { type Database, tokenKeyOf } from "@unpublished/database";
import { keyBytes } from "./secret.ts";

export { type MadeSecret, makeSecret, readSecret, type Secret } from "./secret.ts";

/** Once, when a server starts: the key never changes (rule 2). `database` is that of the directory. */
export const readTokenKey = async (database: Database): Promise<Uint8Array> => keyFrom(await tokenKeyOf(database));

/** Without the right key a server must not go on: it would refuse every token. No error shows any part of it. */
export function keyFrom(text: string | undefined): Uint8Array {
  if (text === undefined) {
    throw new Error("This database has no key for tokens yet. Run `migrate expand`, then start the app again.");
  }
  const key = Buffer.from(text, "base64url");
  if (key.length !== keyBytes || key.toString("base64url") !== text) {
    throw new Error("The key for tokens in the table sys_token_key is damaged. Put it back from a backup.");
  }
  return key;
}
