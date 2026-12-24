// The keys that an app makes from `core.appKey`, one for each purpose, such as the marks of pages (RFC 27 rule 25).
import type { webcrypto } from "node:crypto";
import type { LoadedApp, Secret } from "@unpublished/contracts";
import { isSafe } from "@unpublished/kernel";
import { appKeyFor, type KeyWarning } from "./app-key.ts";

export interface PurposeKey {
  /** Says which `core.appKey` it was made from. This is no secret. */
  readonly mark: string;
  /** Good only for making further keys from it with HKDF. Nobody can read it, not even who has it. */
  readonly key: webcrypto.CryptoKey;
}

const { subtle } = globalThis.crypto;
const keyBytes = 32;
const markBytes = 4;

const forHkdf = (bytes: Uint8Array<ArrayBuffer>) =>
  subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits", "deriveKey"]);

/** Without a salt, because `core.appKey` is random already. */
async function derive(from: webcrypto.CryptoKey, purpose: string, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const algorithm = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(purpose) };
  return new Uint8Array(await subtle.deriveBits(algorithm, from, length * 8));
}

/** The setting is a text, and counts as UTF-8. The key that an app makes for itself in development is bytes (RFC 31 rule 12). */
export type AppKey = Secret | Uint8Array<ArrayBuffer>;

const wholeOf = (appKey: AppKey) =>
  forHkdf(appKey instanceof Uint8Array ? appKey : new TextEncoder().encode(appKey.reveal()));

/** One key for each of `appKeys`, in their order. While `core.appKey` is being changed there are two, the newer one first. */
export const keysFor = (purpose: string, appKeys: readonly AppKey[]): Promise<readonly PurposeKey[]> =>
  Promise.all(
    appKeys.map(async (appKey) => {
      const whole = await wholeOf(appKey);
      const mark = Buffer.from(await derive(whole, "key-mark", markBytes)).toString("hex");
      return { mark, key: await forHkdf(await derive(whole, purpose, keyBytes)) };
    }),
  );

/** For HMAC with SHA-256. It can be used, and not read. */
async function hmacKeyFor(purpose: string, appKey: AppKey): Promise<webcrypto.CryptoKey> {
  const bytes = await derive(await wholeOf(appKey), purpose, keyBytes);
  return subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** What `isSafe` says of a key alone: the address is only there so that nothing else is at fault. */
const isGood = (key: Secret) =>
  isSafe({ appKey: key.reveal(), publicUrl: "https://" }, { mode: "production" }).length === 0;

/** What a running app makes from `core.appKey`. */
export interface AppKeys {
  /** With which it makes and reads the marks of pages. */
  readonly markKeys: readonly PurposeKey[];
  /** For signing in (RFC 52 rules 5 and 10). */
  readonly accountKeys: { readonly tries: webcrypto.CryptoKey; readonly known: webcrypto.CryptoKey };
}

/** Only an app in development makes a key by itself, and keeps it in `.run` (RFC 31 rule 12). */
export async function appKeysOf(
  appFolder: string,
  { core, mode }: Pick<LoadedApp, "core" | "mode">,
): Promise<{ readonly keys: AppKeys; readonly warning?: KeyWarning }> {
  const own = core.get<Secret | undefined>("appKey");
  const good = own !== undefined && isGood(own) ? own : undefined;
  if (good === undefined && mode.mode !== "development") {
    throw new TypeError("An app in production does not start without a safe core.appKey."); // `loadApp` says it before.
  }
  const { key, warning } = await appKeyFor(appFolder, good);
  const markKeys = await keysFor("page-mark", [key]);
  const accountKeys = { tries: await hmacKeyFor("tries", key), known: await hmacKeyFor("known-browser", key) };
  return { keys: { markKeys, accountKeys }, ...(warning && { warning }) };
}
