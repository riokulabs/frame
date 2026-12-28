// The tokens of members (RFC 39). So far their secrets, the keys of the app for them, who comes with one, making one and
// stopping one.
import type { Asker } from "@unpublished/access";
import type { Database } from "@unpublished/database";
import type { Save } from "../save/save.ts";
import { createToken, type MadeToken, type NewToken } from "./create.ts";
import type { TokenKeys } from "./key-ring.ts";
import { type ReadBefore, type TokenAnswer, whoAskEach, whoAsks } from "./who-asks.ts";

export type { MadeToken, NewToken } from "./create.ts";
export { TokenKeyRing, type TokenKeys } from "./key-ring.ts";
export { isInForm, type MadeSecret, makeSecret, readSecret, type Secret } from "./secret.ts";
export { type StopToken, stopTokenWith } from "./stop.ts";
export type { TokenAnswer } from "./who-asks.ts";

export interface TokenStore {
  /** Takes the text after `Bearer` (rules 6 to 9). `before`: whoever has read that text already need not do it twice. */
  whoAsks(secret: string, before?: ReadBefore): Promise<TokenAnswer>;
  /** The same for up to 200, in their order. */
  whoAskEach(secrets: readonly string[]): Promise<readonly TokenAnswer[]>;
  /** The key for `create`, before the transaction. Nothing if the keys stand beside the tokens. */
  keyBefore(): Promise<Uint8Array | undefined>;
  /** In the action that `save` began, for the member who asks (rules 12 to 15 and 35). */
  create(save: Save, by: Asker, token: NewToken, key?: Uint8Array): Promise<MadeToken>;
}

/** `database` holds the workspaces. */
export const makeTokenStore = (database: Database, keys: TokenKeys): TokenStore => ({
  whoAsks: (secret, before) => whoAsks(database, keys, secret, before),
  whoAskEach: (secrets) => whoAskEach(database, keys, secrets),
  keyBefore: () => keys.beforeNewToken(),
  create: (save, by, token, key) => createToken(save, { keys, key }, by, token),
});
