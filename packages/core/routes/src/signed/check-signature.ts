// Whether a message was signed with the secret that this app and the sender share.
import { createHmac, timingSafeEqual } from "node:crypto";

type Part = "{id}" | "{time}" | "{body}";

/** What a message says of itself in its headers. */
interface Stated {
  /** Several, while a sender replaces its secret. One that is right is enough. */
  readonly signatures: readonly string[];
  readonly time?: string;
  readonly id?: string;
}
export interface KnownScheme {
  readonly encoding: "hex" | "base64";
  /** The text that is signed, in its order. Whatever is no part stands there as it is. */
  readonly signs: readonly (Part | (string & {}))[];
  readonly keyFrom: (secret: string) => Uint8Array | undefined;
  /** Nothing, if a header is missing or has another form. */
  readonly read: (header: (name: string) => string | undefined) => Stated | undefined;
  /** The headers that say this, by their names in small letters. The other way round than `read`. */
  readonly write: (signed: { readonly signature: string; readonly time: string; readonly id: string }) => {
    readonly [name: string]: string;
  };
}

export interface CheckedMessage {
  readonly header: (name: string) => string | undefined;
  /** As they came. */
  readonly body: Uint8Array;
  readonly now: number;
}
export type SignatureResult =
  | { readonly ok: true; readonly id?: string }
  /** For the log alone. Whoever sent it hears the same in each case. */
  | { readonly ok: false; readonly why: "missing" | "wrong" | "too old" };

/** Before and after the time of the server. */
const mostMs = 5 * 60_000;
const digits = /^[1-9]\d{0,14}$/u;
const ids = /^[\w-]{1,190}$/u;
const forms = { hex: /^[\da-f]{64}$/iu, base64: /^[A-Za-z\d+/]{43}=$/u } as const;

export function checkSignature(
  scheme: KnownScheme,
  key: Uint8Array,
  { header, body, now }: CheckedMessage,
): SignatureResult {
  const stated = scheme.read(header);
  if (stated === undefined || !fits(stated.time, digits) || !fits(stated.id, ids)) {
    return refused("missing");
  }
  if (!isSigned(scheme, key, stated, body)) {
    return refused("wrong");
  }
  if (stated.time !== undefined && Math.abs(now - Number(stated.time) * 1_000) > mostMs) {
    return refused("too old");
  }
  return { ok: true, ...(stated.id !== undefined && { id: stated.id }) };
}

const fits = (text: string | undefined, form: RegExp): boolean => text === undefined || form.test(text);

/** What the right signature is, as bytes. */
export function signatureOf(
  { signs }: KnownScheme,
  key: Uint8Array,
  stated: Pick<Stated, "time" | "id">,
  body: Uint8Array,
): Buffer {
  const parts: Readonly<Record<string, string | Uint8Array | undefined>> = {
    "{body}": body,
    "{time}": stated.time,
    "{id}": stated.id,
  };
  const made = createHmac("sha256", key);
  for (const part of signs) {
    made.update(parts[part] ?? part);
  }
  return made.digest();
}

function isSigned(scheme: KnownScheme, key: Uint8Array, stated: Stated, body: Uint8Array): boolean {
  const { encoding } = scheme;
  const expected = signatureOf(scheme, key, stated, body);
  // Each is compared, so nobody learns from the time which one was nearly right.
  return stated.signatures
    .filter((given) => forms[encoding].test(given))
    .map((given) => timingSafeEqual(Buffer.from(given, encoding), expected))
    .includes(true);
}

const refused = (why: Extract<SignatureResult, { ok: false }>["why"]): SignatureResult => ({ ok: false, why });
