// Encrypts a text so that only this app can read it, and only where it belongs (RFC 27 rules 23 to 25).
import type { webcrypto } from "node:crypto";
import { LastUsed } from "./last-used.ts";

const { subtle } = globalThis.crypto;
const ivBytes = 12;
const tagBytes = 16;

/** By the key that they come from: the same workspace has another one for each key of an app, and for each app. */
const kept = new WeakMap<webcrypto.CryptoKey, LastUsed<Promise<webcrypto.CryptoKey>>>();
const mostKept = 1_000;

/**
 * For one workspace. `from` is good only for HKDF, and what comes out can be used, but not read. Making one costs more than
 * all the rest of a mark, so the last ones are kept.
 */
export function sealKey(from: webcrypto.CryptoKey, workspaceId: string): Promise<webcrypto.CryptoKey> {
  const keys = kept.get(from) ?? new LastUsed(mostKept);
  kept.set(from, keys);
  return keys.get(workspaceId, () => {
    const key = derived(from, workspaceId);
    // Otherwise one failure would last as long as the app runs.
    key.catch(() => keys.forget(workspaceId, key));
    return key;
  });
}

const derived = (from: webcrypto.CryptoKey, workspaceId: string): Promise<webcrypto.CryptoKey> =>
  subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: new TextEncoder().encode(workspaceId) },
    from,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

/** `bound` is not in the result. Whoever opens it has to know the same. */
export async function seal(key: webcrypto.CryptoKey, text: string, bound: string): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(ivBytes));
  const sealed = await subtle.encrypt(gcm(iv, bound), key, new TextEncoder().encode(text));
  return Buffer.concat([iv, new Uint8Array(sealed)]).toString("base64url");
}

/** Nothing if it was changed, or made with another key or for something else. */
export async function unseal(key: webcrypto.CryptoKey, sealed: string, bound: string): Promise<string | undefined> {
  const bytes = Buffer.from(sealed, "base64url");
  // Buffer passes over what is no base64url, so several texts would give the same bytes.
  if (bytes.length < ivBytes + tagBytes || bytes.toString("base64url") !== sealed) {
    return undefined;
  }
  const iv = new Uint8Array(bytes.subarray(0, ivBytes));
  try {
    const text = await subtle.decrypt(gcm(iv, bound), key, new Uint8Array(bytes.subarray(ivBytes)));
    return new TextDecoder().decode(text);
  } catch (error) {
    if (error instanceof DOMException && error.name === "OperationError") {
      return undefined;
    }
    throw error;
  }
}

const gcm = (iv: Uint8Array<ArrayBuffer>, bound: string) => ({
  name: "AES-GCM",
  iv,
  additionalData: new TextEncoder().encode(bound),
  tagLength: tagBytes * 8,
});
