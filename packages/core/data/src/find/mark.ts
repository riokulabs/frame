// The mark after which the next page begins (RFC 27 rules 23 to 25). It tells nothing to whoever has it.
import { randomBytes, type webcrypto } from "node:crypto";
import type { Asker } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import { plainForm } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { seal, unseal } from "../seal.ts";

/** Good for the purpose `page-mark` alone. `mark` says which `core.appKey` it came from. */
export interface MarkKey {
  readonly mark: string;
  readonly key: webcrypto.CryptoKey;
}

/** What a mark is bound to. With anything else here it is not good. */
export interface MarkFor {
  readonly workspaceId: string;
  /** Nobody on an open route, whose code reads with a role alone. */
  readonly asker: Asker | undefined;
  /** Those with which code reads in place of the asker. It may see more, so its place in a list is for this code alone. */
  readonly roles?: readonly string[];
  /** As it was sent. What only says how much of the list to give does not count. */
  readonly question: { readonly [name: string]: Json };
  /** Another one when the order of IDs or of the options of a sorted field changed. */
  readonly order: string;
}

/** The last record of a page: its values for the fields of `sort`, in their order, and its ID. */
export interface LastRecord {
  readonly values: readonly Json[];
  readonly id: string;
}

const longest = 65_536; // characters
const step = 64; // bytes

/** Otherwise the length of a mark would tell how long a hidden value is. JSON allows spaces at the end. */
const filled = (text: string) => text + " ".repeat(-Buffer.byteLength(text) & (step - 1));

/** For a process without `core.appKey`, such as a command. Its marks end with it. */
let ofProcess: Promise<readonly MarkKey[]> | undefined;
export const keysOfProcess = (): Promise<readonly MarkKey[]> => {
  ofProcess ??= newKeys();
  return ofProcess;
};
async function newKeys(): Promise<readonly MarkKey[]> {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const key = await globalThis.crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits"]);
  return [{ mark: randomBytes(4).toString("hex"), key }];
}

const sealedFor = ({ key: from }: MarkKey, about: MarkFor) => ({
  ...{ from, workspaceId: about.workspaceId, bound: boundTo(about) },
});

/** The first of `keys` writes. */
export async function writeMark(keys: readonly MarkKey[], about: MarkFor, last: LastRecord): Promise<string> {
  const [newest] = keys;
  if (newest === undefined) {
    throw new Error("A mark needs a key.");
  }
  const text = filled(JSON.stringify([last.values, last.id]));
  return `${newest.mark}.${await seal(text, sealedFor(newest, about))}`;
}

export async function readMark(keys: readonly MarkKey[], about: MarkFor, mark: string): Promise<LastRecord> {
  const made = mark.length > longest ? undefined : keys.find((one) => mark.startsWith(`${one.mark}.`));
  const text = made && (await unseal(mark.slice(made.mark.length + 1), sealedFor(made, about)));
  if (text === undefined) {
    throw new RaisedDataError(
      "data.page_mark_invalid",
      "This mark is not good for this question. Begin with the first page.",
    );
  }
  const [values, id] = JSON.parse(text) as [readonly Json[], string]; // only writeMark can have made it
  return { values, id };
}

/** A token is the same one with its new secret, so a program that got one goes on with its list. */
function plainAsker(asker: Asker) {
  if (asker.kind === "token") {
    const { secret: _, ...token } = asker;
    return token;
  }
  return "agents" in asker ? { ...asker, agents: [...asker.agents] } : { ...asker };
}

function boundTo({ workspaceId, asker, roles = [], question, order }: MarkFor): string {
  const { after, offset, limit, count, ...asked } = question;
  const by = {
    asker: asker === undefined ? null : plainAsker(asker),
    ...(roles.length > 0 && { roles: [...roles].sort() }),
  };
  return plainForm({ workspaceId, ...by, question: asked, order });
}

/** One page. Its mark, and the one after which it begins, are for `about` alone. */
export async function markedPage<Found extends { readonly last?: LastRecord }>(
  keys: readonly MarkKey[],
  { after, ...about }: MarkFor & { readonly after: string | undefined },
  list: (mark: LastRecord | undefined) => Promise<Found>,
): Promise<Omit<Found, "last"> & { readonly next?: string }> {
  const mark = after === undefined ? undefined : await readMark(keys, about, after);
  const { last, ...page } = await list(mark);
  return last === undefined || keys.length === 0 ? page : { ...page, next: await writeMark(keys, about, last) };
}
