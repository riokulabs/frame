// What proves a changed value in the history, also when the value is gone (RFC 24 rules 37, 38 and 49).
import type { Json } from "@unpublished/contracts";
import { hashOf, plainForm } from "@unpublished/schema";

const longest = 8192; // bytes

/** A value as it stands in the history. It says its kind, so that one that looks like `{ large }` is still told apart. */
export type Kept = { readonly value: Json } | { readonly large: string };

/** A large value stands there by its hash, and every other one as it is. */
export function asKept(value: Json): Kept {
  const plain = plainForm(value);
  return Buffer.byteLength(plain) > longest ? { large: hashOf(plain) } : { value };
}

/**
 * The hash of one changed field. It can be worked out again when a large value is gone. Rows that are saved depend on
 * it: another way of making it needs a new number in `form` (rule 59).
 */
export const hashOfChange = (salt: string, old: Kept, now: Kept): string => hashOf(plainForm([salt, old, now]));
