// Makes a new record (RFC 24 rules 5 to 7, 9, 22, 23, 26 to 30 and 32).
import type { Principal } from "@unpublished/access";
import type { RecordValues } from "@unpublished/contracts";
import { type Collection, pointsToSeveral } from "@unpublished/schema";
import { DataError } from "../error.ts";
import type { Put } from "../held-writes.ts";

import { contentOf } from "./content.ts";
import { counted } from "./counter.ts";
import type { Finals } from "./finals.ts";
import { get } from "./get.ts";
import { checkLinks, loadedWithLinks } from "./links.ts";
import type { Place } from "./lock.ts";
import type { LookedUp } from "./looked-up.ts";
import { contentHash, isSame, isUsed, noteMade } from "./made.ts";
import { checkCreate, type NewRecord, readsAlways, rightBy } from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { checkCount, withLinks, writeLinks } from "./several-links.ts";
import { idTaken, writeNew } from "./write.ts";

export interface Creation extends Omit<Place, "catalog"> {
  readonly head: CommitHead;
  /** The name of the action or hook that makes it. */
  readonly part: string;
  /** The request itself named this action. */
  readonly asked: boolean;
  readonly bearers: readonly Principal[];
  readonly collection: Collection;
  readonly finals: Finals;
  readonly lookedUp: LookedUp;
  readonly put: Put;
}

/** What the same caller has made before with the same content, as it is now (rule 28). */
export interface Repeated {
  readonly id: string;
  readonly version: number;
}
export type Created = { readonly record: NewRecord } | { readonly repeated: Repeated };

/** The right comes first, then the content, then the ID: whoever may not create learns nothing of either. */
export async function create(creation: Creation, given: RecordValues): Promise<Created> {
  const { access, tables, session, head, part, bearers, collection } = creation;
  const creating = rightBy(access, bearers, `${collection.name}.create`, part);
  const { id: chosen, filled: content } = contentOf(collection, given, {
    isFromCode: creating.declared,
    isReadable: readsAlways(access, bearers, collection),
  });
  const filled = await withLinks(creation, bearers, content, () => []);
  const hash = chosen && contentHash(collection, chosen, given, filled);
  const isTaken = chosen !== undefined && (await isUsed(session, chosen));
  // Before the rights to what it points to: they can have changed since it was made.
  const repeated = isTaken && hash ? await repeatedBy(creation, creating.declared, chosen, hash) : undefined;
  if (repeated !== undefined) {
    return { repeated };
  }
  const id = chosen ?? head.newId();
  const [at, by] = [head.now, head.member ?? null];
  const system = { id, version: 1, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by };
  const checked: NewRecord = { collection, id, system, filled };
  await checkLinks(creation, bearers, checked, (one) => creation.lookedUp.has(creation, one));
  checkCreate(creating, checked, await loadedWithLinks(creation, bearers, checked, creating.rule));
  if (isTaken) {
    throw idTaken();
  }
  const several = filled.filter(({ field }) => pointsToSeveral(field));
  for (const { value } of several) {
    checkCount(value as readonly string[], undefined);
  }
  const record = { ...checked, filled: await counted(session, collection, filled) };
  await writeNew(session, tables, record, { isGiven: chosen !== undefined, put: creation.put });
  for (const one of several) {
    await writeLinks(session, tables, record, one, { gone: [], come: one.value as readonly string[] });
  }
  if (hash !== undefined) {
    await noteMade(session, head, record, hash);
  }
  creation.finals.changed({ collection, id, rule: creating.rule });
  return { record };
}

/** Nothing for code and for a called action: the rest of that code would run a second time. */
async function repeatedBy(creation: Creation, declared: boolean, id: string, hash: string) {
  const { asked, session, head, bearers, collection } = creation;
  if (!asked || declared || !(await isSame(session, head, id, hash))) {
    return undefined;
  }
  try {
    const { version } = await get(creation, { collection, bearers, id }, { select: [] });
    return { id, version };
  } catch (error) {
    if (error instanceof DataError && error.code === "data.not_found") {
      return undefined; // Gone, or no longer theirs to read.
    }
    throw error;
  }
}
