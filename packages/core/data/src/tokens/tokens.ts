// The tokens of members (RFC 39). So far their secrets, the key of the app for them, who comes with one, making one and
// stopping one.
import type { Asker } from "@unpublished/access";
import { type Database, tokenKeyOf } from "@unpublished/database";
import type { Save } from "../save/save.ts";
import { createToken, type MadeToken, type NewToken } from "./create.ts";
import { keyBytes } from "./secret.ts";
import { type TokenAnswer, whoAsks } from "./who-asks.ts";

export type { MadeToken, NewToken } from "./create.ts";
export { type MadeSecret, makeSecret, readSecret, type Secret } from "./secret.ts";
export { type StopToken, stopTokenWith } from "./stop.ts";
export type { TokenAnswer } from "./who-asks.ts";

export interface TokenStore {
  /** Takes the text after `Bearer` (rules 6 to 9). */
  whoAsks(secret: string): Promise<TokenAnswer>;
  /** In the action that `save` began, for the member who asks (rules 12 to 15 and 35). */
  create(save: Save, by: Asker, token: NewToken): Promise<MadeToken>;
}

/** `database` holds the workspaces, and `key` is what `readTokenKey` gave. */
export const makeTokenStore = (database: Database, key: Uint8Array): TokenStore => ({
  whoAsks: (secret) => whoAsks(database, key, secret),
  create: (save, by, token) => createToken(save, key, by, token),
});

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
