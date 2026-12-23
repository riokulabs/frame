// The keys that an app makes from `core.appKey`, one for each purpose, such as the marks of pages (RFC 27 rule 25).
import type { webcrypto } from "node:crypto";
import type { Secret } from "@unpublished/contracts";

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

/** One key for each of `appKeys`, in their order. While `core.appKey` is being changed there are two, the newer one first. */
export const keysFor = (purpose: string, appKeys: readonly AppKey[]): Promise<readonly PurposeKey[]> =>
  Promise.all(
    appKeys.map(async (appKey) => {
      const whole = await forHkdf(appKey instanceof Uint8Array ? appKey : new TextEncoder().encode(appKey.reveal()));
      const mark = Buffer.from(await derive(whole, "key-mark", markBytes)).toString("hex");
      return { mark, key: await forHkdf(await derive(whole, purpose, keyBytes)) };
    }),
  );
