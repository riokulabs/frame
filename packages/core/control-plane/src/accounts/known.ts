// Whether somebody was signed in from a browser before, with this address and the password of now (RFC 52 rules 10 and 11).
import { createHash, randomBytes, timingSafeEqual, type webcrypto } from "node:crypto";

/** In milliseconds: 90 days. */
const lifetime = 7_776_000_000;
const randomBytesOf = 16;
/** The random ones, and 8 with the time when it ends. */
const openBytes = 24;
const allBytes = 56;

/** Only the address has no fixed length, and it comes last, so two different contents never give the same bytes. */
async function sealOf(key: webcrypto.CryptoKey, open: Uint8Array, passwordHash: string, address: string) {
  const content = Buffer.concat([open, createHash("sha256").update(passwordHash).digest(), Buffer.from(address)]);
  return new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, content));
}

/** For the cookie. `key` is one for HMAC with SHA-256, made from `core.appKey` for the purpose `known-browser`. */
export async function newKnown(key: webcrypto.CryptoKey, address: string, passwordHash: string): Promise<string> {
  const open = Buffer.alloc(openBytes);
  randomBytes(randomBytesOf).copy(open);
  open.writeBigUInt64BE(BigInt(Date.now() + lifetime), randomBytesOf);
  return Buffer.concat([open, await sealOf(key, open, passwordHash, address)]).toString("base64url");
}

/** By what a browser is counted that is known for this address. `undefined`: it is not. Without a user, none is. */
export async function browserIn(
  key: webcrypto.CryptoKey,
  known: string,
  address: string,
  passwordHash: string | undefined,
): Promise<string | undefined> {
  const bytes = Buffer.from(known, "base64url");
  if (passwordHash === undefined || bytes.length !== allBytes || bytes.toString("base64url") !== known) {
    return undefined;
  }
  const open = bytes.subarray(0, openBytes);
  const isRight = timingSafeEqual(bytes.subarray(openBytes), await sealOf(key, open, passwordHash, address));
  const isOver = open.readBigUInt64BE(randomBytesOf) <= BigInt(Date.now());
  return isRight && !isOver ? open.toString("base64url", 0, randomBytesOf) : undefined;
}
