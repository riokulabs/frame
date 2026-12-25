// The secret of a token: making it, and telling it from every other text without the database (RFC 39 rules 1 to 5).
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { hashOf } from "@unpublished/schema";

export interface Secret {
  /** Its first 16 bytes, by which it is found, written as an ID. */
  readonly id: string;
  readonly workspaceId: string;
  /** What the app keeps of it: `sha256:` and the hash of the whole text. */
  readonly hash: string;
  /** Its first 12 characters, by which a person recognizes it. */
  readonly start: string;
}
export interface MadeSecret extends Secret {
  /** To be shown once, and to be kept nowhere. */
  readonly text: string;
}

const idBytes = 16;
const randomPartBytes = 32;
const sealedBytes = 2 * idBytes + randomPartBytes;
const sealBytes = 16;
export const keyBytes = 32;
const prefix = "fwt_";
const form = /^fwt_[A-Za-z0-9_-]{107}$/;
const length = 111;

/** The ID is a UUID of version 4: the type `uuid` of MariaDB does not take every 16 bytes. */
export const makeSecret = (workspaceId: string, key: Uint8Array): MadeSecret =>
  secretOf({ id: bytesOf(randomUUID()), workspaceId, random: randomBytes(randomPartBytes) }, key);

/** Only for `makeSecret` and its test: nobody else chooses the random bytes. */
export function secretOf(
  { id, workspaceId, random }: { readonly id: Uint8Array; readonly workspaceId: string; readonly random: Uint8Array },
  key: Uint8Array,
): MadeSecret {
  const workspace = bytesOf(workspaceId);
  if (workspace.length !== idBytes || idOf(workspace) !== workspaceId) {
    throw new TypeError("A secret needs the ID of a workspace.");
  }
  const front = Buffer.concat([id, workspace, random]);
  const text = `${prefix}${Buffer.concat([front, sealOf(front, key)]).toString("base64url")}`;
  return { text, ...described(text, front) };
}

/** Nothing if this app made no such text. It can still have ended, or have been stopped. */
export function readSecret(text: unknown, keys: readonly Uint8Array[]): Secret | undefined {
  keys.forEach(checkKey);
  if (!isInForm(text)) {
    return undefined;
  }
  const written = text.slice(prefix.length);
  const bytes = Buffer.from(written, "base64url");
  const front = bytes.subarray(0, sealedBytes);
  // Two bits of the last character mean nothing, so four texts have the same bytes (rule 3).
  const seal = bytes.subarray(sealedBytes);
  return bytes.toString("base64url") === written && keys.some((key) => timingSafeEqual(seal, sealOf(front, key)))
    ? described(text, front)
    : undefined;
}

/** Whether it can be a token of some app. The length first, so that a long text costs nothing. */
export const isInForm = (text: unknown): text is string =>
  typeof text === "string" && text.length === length && form.test(text);

const described = (text: string, front: Buffer): Secret => ({
  id: idOf(front.subarray(0, idBytes)),
  workspaceId: idOf(front.subarray(idBytes, 2 * idBytes)),
  hash: hashOf(text),
  start: text.slice(0, 12),
});

function sealOf(front: Uint8Array, key: Uint8Array): Uint8Array {
  checkKey(key);
  return createHmac("sha256", key).update(front).digest().subarray(0, sealBytes);
}

function checkKey({ length: given }: Uint8Array): void {
  if (given !== keyBytes) {
    throw new TypeError(`The key for the secrets of tokens has ${given} bytes in place of ${keyBytes}.`);
  }
}

const bytesOf = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");
const idOf = (bytes: Buffer) => bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
