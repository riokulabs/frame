// Lets only so many tries through, however many ask at the same moment and on however many servers (RFC 52).
import type { webcrypto } from "node:crypto";
import { isIPv6 } from "node:net";
import type { Tries } from "@unpublished/database";

export interface Limit {
  /** Made with `aboutOf`. */
  readonly about: string;
  readonly seconds: number;
  readonly most: number;
}

/** The counts of rule 2, and how long a try counts for each, in seconds. */
const lasts = {
  ...{ account: 900, browser: 900, network: 900 },
  ...{ "sign-ups": 3600, "sign-up": 3600, taken: 3600, "new-password": 3600 },
};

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

/** What counts of a sender (rule 4): of an address of IPv6 only the first 64 bits, because one person has all the rest. */
export function networkOf(sender: string): string {
  if (!isIPv6(sender) || sender.includes("%")) {
    return sender;
  }
  const [before = "", behind] = new URL(`http://[${sender}]`).hostname.slice(1, -1).split("::");
  const [first, last] = [before, behind ?? ""].map((part) => part.split(":").filter((group) => group !== ""));
  const zeros = Array.from({ length: 8 - (first?.length ?? 0) - (last?.length ?? 0) }, () => "0");
  return `${[...(first ?? []), ...zeros, ...(last ?? [])].slice(0, 4).join(":")}::/64`;
}

/** `key` as for `aboutOf`. */
export async function limitOf(
  key: webcrypto.CryptoKey,
  count: keyof typeof lasts,
  value: string,
  most: number,
): Promise<Limit> {
  return { about: await aboutOf(key, count, value), seconds: lasts[count], most };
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

const minute = 60_000;
const mostAtOnce = 10_000;

/** Rule 6, until what it gives is called. It does not keep the process alive. */
export function removeEndedTries(tries: Tries): () => void {
  let isRemoving = false;
  const remove = async () => {
    if (isRemoving) {
      return;
    }
    isRemoving = true;
    // They count for nothing any more. If the database is away, the next minute is early enough.
    await tries.removeEndedTries(mostAtOnce).catch(() => {});
    isRemoving = false;
  };
  const timer = setInterval(remove, minute).unref();
  return () => clearInterval(timer);
}
