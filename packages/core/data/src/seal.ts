// Encrypts a text so that only this app can read it, and only where it belongs (RFC 27 rules 23 to 25).
import { createCipheriv, createDecipheriv, createSecretKey, type KeyObject, type webcrypto } from "node:crypto";
import { LastUsed } from "./last-used.ts";

const { subtle } = globalThis.crypto;
const cipher = "aes-256-gcm";
const ivBytes = 12;
const authTagLength = 16; // bytes

/** By the key that they come from: the same workspace has another one for each key of an app, and for each app. */
const kept = new WeakMap<webcrypto.CryptoKey, LastUsed<Promise<KeyObject>>>();
const mostKept = 1_000;

/**
 * For one workspace. Making one costs more than all the rest of a mark, so the last ones are kept. Whoever has one can read it, so
 * it never leaves this file. `from`, which is that of all workspaces, can be used but not read.
 */
function sealKey(from: webcrypto.CryptoKey, workspaceId: string): Promise<KeyObject> {
  const keys = kept.get(from) ?? new LastUsed(mostKept);
  kept.set(from, keys);
  return keys.get(workspaceId, () => {
    const key = derived(from, workspaceId);
    // Otherwise one failure would last as long as the app runs.
    key.catch(() => keys.forget(workspaceId, key));
    return key;
  });
}

async function derived(from: webcrypto.CryptoKey, workspaceId: string): Promise<KeyObject> {
  const algorithm = {
    ...{ name: "HKDF", hash: "SHA-256" },
    ...{ salt: new Uint8Array(), info: new TextEncoder().encode(workspaceId) },
  };
  const bytes = new Uint8Array(await subtle.deriveBits(algorithm, from, 256));
  const key = createSecretKey(bytes);
  bytes.fill(0);
  return key;
}

/** Which key it is: good only for HKDF, and for one workspace. */
export interface SealedFor {
  readonly from: webcrypto.CryptoKey;
  readonly workspaceId: string;
  /** Not in the result. Whoever opens it has to know the same. */
  readonly bound: string;
}

/** With `node:crypto`, because `subtle` hands even a hundred bytes to another thread, and that costs more than the work. */
export async function seal(text: string, { from, workspaceId, bound }: SealedFor): Promise<string> {
  const key = await sealKey(from, workspaceId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(ivBytes));
  const sealing = createCipheriv(cipher, key, iv, { authTagLength }).setAAD(Buffer.from(bound));
  return Buffer.concat([iv, sealing.update(text, "utf8"), sealing.final(), sealing.getAuthTag()]).toString("base64url");
}

/** Nothing if it was changed, or made with another key or for something else. */
export async function unseal(sealed: string, { from, workspaceId, bound }: SealedFor): Promise<string | undefined> {
  const bytes = Buffer.from(sealed, "base64url");
  // Buffer passes over what is no base64url, so several texts would give the same bytes.
  if (bytes.length < ivBytes + authTagLength || bytes.toString("base64url") !== sealed) {
    return undefined;
  }
  const key = await sealKey(from, workspaceId);
  const end = bytes.length - authTagLength;
  const opening = createDecipheriv(cipher, key, bytes.subarray(0, ivBytes), { authTagLength })
    .setAAD(Buffer.from(bound))
    .setAuthTag(bytes.subarray(end));
  const text = opening.update(bytes.subarray(ivBytes, end));
  try {
    opening.final(); // Only this says whether it was changed. Nobody has seen the text before.
  } catch {
    return undefined;
  }
  return text.toString("utf8");
}
