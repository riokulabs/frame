// A seal on the secret of a sign-in, so that a server sees without the database that this app made it (RFC 64). It says
// nothing about who that is, or whether the sign-in still counts.
import { createHmac, timingSafeEqual } from "node:crypto";

/** The key is that of the tokens. With this in front, no seal of the one can be one of the other. */
const purpose = "sign-in\0";
const sealBytes = 16;
/** A dot stands in no base64url. */
const form = /^(.+)\.([A-Za-z0-9_-]{22})$/s;

/** For the cookie. The table keeps the hash of the secret without its seal. */
export const sealSignIn = (secret: string, key: Uint8Array): string =>
  `${secret}.${sealOf(secret, key).toString("base64url")}`;

/**
 * With a seal that fits none of the keys, the secret in front of it still counts: its key may have ended, and that signs
 * nobody out. The hash in the table decides, and a secret has no dot.
 */
export function readSignIn(
  text: string,
  keys: readonly Uint8Array[],
): { readonly secret: string; readonly isSealed: boolean } {
  const [, secret, written] = form.exec(text) ?? [];
  if (secret === undefined || written === undefined) {
    return { secret: text, isSealed: false };
  }
  const given = Buffer.from(written, "base64url");
  // Some bits of the last character mean nothing, so several texts have the same bytes.
  const isSealed =
    given.toString("base64url") === written && keys.some((key) => timingSafeEqual(given, sealOf(secret, key)));
  return { secret, isSealed };
}

const sealOf = (secret: string, key: Uint8Array): Buffer =>
  createHmac("sha256", key).update(purpose).update(secret).digest().subarray(0, sealBytes);
