// The mark after which the next page begins (RFC 27 rules 23 to 25). It tells nothing to whoever has it.
import type { webcrypto } from "node:crypto";
import type { Asker } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import { plainForm } from "@unpublished/schema";
import { DataError } from "../save/save.ts";
import { seal, sealKey, unseal } from "../seal.ts";

/** Good for the purpose `page-mark` alone. `mark` says which `core.appKey` it came from. */
export interface MarkKey {
  readonly mark: string;
  readonly key: webcrypto.CryptoKey;
}

/** What a mark is bound to. With anything else here it is not good. */
export interface MarkFor {
  readonly workspaceId: string;
  readonly asker: Asker;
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

/** The first of `keys` writes. */
export async function writeMark(keys: readonly MarkKey[], about: MarkFor, last: LastRecord): Promise<string> {
  const [newest] = keys;
  if (newest === undefined) {
    throw new Error("A mark needs a key.");
  }
  const text = JSON.stringify([last.values, last.id]);
  return `${newest.mark}.${await seal(await sealKey(newest.key, about.workspaceId), text, boundTo(about))}`;
}

export async function readMark(keys: readonly MarkKey[], about: MarkFor, mark: string): Promise<LastRecord> {
  const made = mark.length > longest ? undefined : keys.find((one) => mark.startsWith(`${one.mark}.`));
  const text =
    made &&
    (await unseal(await sealKey(made.key, about.workspaceId), mark.slice(made.mark.length + 1), boundTo(about)));
  if (text === undefined) {
    throw new DataError(
      "data.page_mark_invalid",
      "This mark is not good for this question. Begin with the first page.",
    );
  }
  const [values, id] = JSON.parse(text) as [readonly Json[], string]; // only writeMark can have made it
  return { values, id };
}

function boundTo({ workspaceId, asker, question, order }: MarkFor): string {
  const { after, offset, limit, count, ...asked } = question;
  const who = "agents" in asker ? { ...asker, agents: [...asker.agents] } : { ...asker };
  return plainForm({ workspaceId, asker: who, question: asked, order });
}
