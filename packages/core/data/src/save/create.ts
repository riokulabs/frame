// Makes a new record (RFC 24 rules 5 to 7, 9, 22, 23, 26 and 32).
import type { Access, Principal } from "@unpublished/access";
import type { RecordValues } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model } from "@unpublished/schema";
import { contentOf } from "./content.ts";
import type { Finals } from "./finals.ts";
import { checkLinks, loadedWithLinks } from "./links.ts";
import { checkCreate, type NewRecord, rightBy } from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { writeNew } from "./write.ts";

export interface Creation {
  readonly model: Model;
  readonly access: Pick<Access, "ruleOf">;
  readonly tables: readonly Table[];
  readonly session: Session;
  readonly head: CommitHead;
  /** The name of the action or hook that makes it. */
  readonly part: string;
  readonly bearers: readonly Principal[];
  readonly collection: Collection;
  readonly finals: Finals;
}

/** The right comes first, then the content, then the ID: whoever may not create learns nothing of either. */
export async function create(creation: Creation, given: RecordValues): Promise<NewRecord> {
  const { access, tables, session, head, part, bearers, collection } = creation;
  const creating = rightBy(access, bearers, `${collection.name}.create`, part);
  const { id = head.newId(), filled } = contentOf(collection, given, creating.declared);
  const [at, by] = [head.now, head.member ?? null];
  const system = { id, version: 1, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by };
  const record: NewRecord = { collection, id, system, filled };
  await checkLinks(creation, bearers, record);
  checkCreate(creating, record, await loadedWithLinks(creation, bearers, record, creating.rule));
  await writeNew(session, tables, record);
  creation.finals.changed({ collection, id, rule: creating.rule });
  return record;
}
