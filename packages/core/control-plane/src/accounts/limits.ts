// Lets only so many tries through, however many ask at the same moment and on however many servers (RFC 52).
import type { webcrypto } from "node:crypto";
import type { Tries } from "@unpublished/database";

export interface Limit {
  /** Made with `aboutOf`. */
  readonly about: string;
  readonly seconds: number;
  readonly most: number;
}

/** `undo` takes back these tries and no other ones. */
export type Tried = { readonly undo: () => Promise<void> } | "reached";

/**
 * What the table says in place of an address or a sender (rule 5). `count` is the name of the count, and has no zero
 * byte. `key` is one for HMAC with SHA-256, made from `core.appKey` for the purpose `tries`.
 */
export async function aboutOf(key: webcrypto.CryptoKey, count: string, value: string): Promise<string> {
  const text = new TextEncoder().encode(`${count}\0${value}`);
  return Buffer.from(await globalThis.crypto.subtle.sign("HMAC", key, text)).toString("base64url");
}

/**
 * Rule 3, for all of them. If one is reached, none of its rows stays. If the database cannot be asked, it fails, and
 * never lets anybody through. A row that was added by then stays, and counts as a try.
 */
export async function tryOnce(tries: Tries, limits: readonly Limit[]): Promise<Tried> {
  for (const { about, most } of limits) {
    if ((await tries.countTries(about)) >= most) {
      return "reached";
    }
  }
  const own: string[] = [];
  for (const { about, seconds } of limits) {
    own.push(await tries.addTry(about, seconds));
  }
  const undo = async () => {
    for (const id of own) {
      await tries.removeTry(id);
    }
  };
  // The first counting lets everybody through who asks at the same moment. Now each one sees the rows of the others.
  for (const { about, most } of limits) {
    if ((await tries.countTries(about)) > most) {
      await undo();
      return "reached";
    }
  }
  return { undo };
}
