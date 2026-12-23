// Makes a new record (RFC 24 rules 5, 9, 22, 23, 26 and 32).
import type { Access, Principal } from "@unpublished/access";
import type { RecordValues } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import { contentOf } from "./content.ts";
import { checkCreate, creatingBy, type NewRecord } from "./rights.ts";
import type { CommitHead } from "./save.ts";
import { writeNew } from "./write.ts";

export interface Creation {
  readonly access: Pick<Access, "ruleOf">;
  readonly tables: readonly Table[];
  readonly session: Session;
  readonly head: CommitHead;
  /** The name of the action or hook that makes it. */
  readonly part: string;
  readonly bearers: readonly Principal[];
  readonly collection: Collection;
}

/** The right comes first, then the content, then the ID: whoever may not create learns nothing of either. */
export async function create(creation: Creation, given: RecordValues): Promise<NewRecord> {
  const { access, tables, session, head, part, bearers, collection } = creation;
  const creating = creatingBy(access, bearers, collection.name, part);
  const { id = head.newId(), filled } = contentOf(collection, given);
  const [at, by] = [head.now, head.member ?? null];
  const system = { id, version: 1, createdAt: at, createdBy: by, updatedAt: at, updatedBy: by };
  const record: NewRecord = { collection, id, system, filled };
  checkCreate(creating, record);
  await writeNew(session, tables, record);
  return record;
}
