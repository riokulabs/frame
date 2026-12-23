// What proves a changed value in the history, also when the value is gone (RFC 24 rules 37, 38 and 49).
import type { Json } from "@unpublished/contracts";
import { hashOf, plainForm } from "@unpublished/schema";

const longest = 8192; // bytes

/** The value as it stands in the history: a large one by its hash, and every other one as it is. */
export function asKept(value: Json): Json {
  const plain = plainForm(value);
  return Buffer.byteLength(plain) > longest ? { large: hashOf(plain) } : value;
}

/**
 * The hash of one changed field. A large value may be given itself or as it stands in the history, so the hash can be
 * worked out again when that value is gone. Rows that are saved depend on it: another way of making it needs a new
 * number in `form` (rule 59).
 */
export const hashOfChange = (salt: string, old: Json, now: Json): string =>
  hashOf(plainForm([salt, asKept(old), asKept(now)]));
