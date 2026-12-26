// Gives the links back that a deletion took away, where nobody has touched them since.
import { DatabaseError, type Session } from "@unpublished/database";
import { type Collection, type Field, nameIn } from "@unpublished/schema";
import { checkLinkBack } from "../delete/delete.ts";
import { DataError } from "../error.ts";
import type { RecordChange } from "../history/history.ts";
import { type About, type Restoring, setLinks, tableIn } from "../save/save.ts";
import type { Fitted } from "./write-back.ts";

interface Lost {
  readonly id: string;
  readonly field: string;
  readonly target: string;
  /** The version of the record after it lost the link. */
  readonly version: number;
}
interface Linked {
  readonly collection: Collection;
  readonly links: readonly { readonly field: Field; readonly target: string }[];
  readonly change: RecordChange;
}

/** The state of such a record may lock it: only the link comes back. */
export async function linkAgain(
  restoring: Restoring,
  { part, bearers }: Pick<About, "part" | "bearers">,
  deletion: string,
  back: readonly Fitted[],
): Promise<readonly Linked[]> {
  const { session, tables, head, history, seen } = restoring;
  const lost = await lostIn(session, deletion, back);
  const places = await placesOf(restoring, lost);
  const free = await stillFree(
    restoring,
    lost.filter(({ id }) => places.has(id)),
  );
  const linked: (Linked & { readonly isSameStep: boolean })[] = [];
  for (const [id, own] of Map.groupBy(free, (one) => one.id)) {
    const { collection, version: before, updated } = places.get(id) ?? noPlace();
    const links = own.flatMap(({ field: key, target }) => {
      const field = collection.fields.find((one) => `${one.owner}.${one.id}` === key);
      return field?.type === "relation" ? [{ field, target }] : []; // A migration can have removed it.
    });
    for (const { field } of links) {
      checkLinkBack(restoring, { part, bearers }, { from: collection, field });
    }
    if (links.length > 0) {
      const isSameStep = history.lastPart(id) === part.place;
      const version = isSameStep ? before : before + 1;
      seen.changed(id, before, version);
      const fields = links.map(({ field, target }) => ({ field, old: null, now: target }));
      const change = {
        ...{ collection, id, version, part: part.place, fields, updated },
        ...({ kind: "update", isLinkedAgain: true } as const),
      };
      linked.push({ collection, links, isSameStep, change });
    }
  }
  const groups = Map.groupBy(linked, ({ collection, links, isSameStep }) =>
    JSON.stringify([
      collection.name,
      isSameStep,
      links.map(({ field, target }) => [field.owner, field.id, target]).sort(),
    ]),
  );
  for (const [first, ...others] of groups.values()) {
    if (first !== undefined) {
      const { collection, links, isSameStep } = first;
      await setLinks(session, tables, {
        ...{ collection, isSameStep, ids: [first, ...others].map(({ change }) => change.id) },
        values: links.map(({ field, target }) => ({ field, value: target })),
        updated: { updatedAt: head.now, updatedBy: head.member ?? null },
      }).catch((error: unknown) => {
        const isTaken = error instanceof DatabaseError && error.code === "database.unique";
        const names = links.map(({ field }) => nameIn(collection, field));
        throw isTaken
          ? new DataError("data.conflict", `Another record of ${collection.name} has this link by now.`, names)
          : error;
      });
    }
  }
  return linked;
}

const noPlace = (): never => {
  throw new TypeError("A record that is locked was not there when it got its link back.");
};

async function lostIn(
  { build, rows, workspaceId }: Session,
  deletion: string,
  back: readonly Fitted[],
): Promise<Lost[]> {
  const query = build
    .selectFrom("sys_trash_link")
    .select(["record", "field", "target", "version"])
    .where("workspace_id", "=", workspaceId)
    .where("deletion", "=", deletion)
    .where(
      "target",
      "in",
      back.map(({ record }) => record.id),
    )
    .orderBy("record");
  const found = await rows(query, { record: "id", field: "text", target: "id", version: "integer" });
  return found.map(({ record, field, target, version }) => ({
    ...{ id: String(record), field: String(field), target: String(target), version: Number(version) },
  }));
}

/** Locks those that are not deleted, and gives where each stands. */
async function placesOf({ model, tables, session, locks }: Restoring, lost: readonly Lost[]) {
  const { build, rows, workspaceId } = session;
  const places = new Map<
    string,
    { collection: Collection; version: number; updated: NonNullable<RecordChange["updated"]> }
  >();
  if (lost.length === 0) {
    return places;
  }
  const records = build.selectFrom("sys_record").select(["id", "collection"]).where("workspace_id", "=", workspaceId);
  const all = await rows(records.where("id", "in", [...new Set(lost.map(({ id }) => id))]), {
    id: "id",
    collection: "text",
  });
  for (const collection of model.collections) {
    const own = all
      .filter((one) => one.collection === `${collection.owner}.${collection.id}`)
      .map(({ id }) => String(id));
    if (own.length > 0) {
      await locks(own.map((id) => ({ collection, id })));
      // Only now, with a statement that begins after the lock. A deleted one has no row.
      const query = build
        .selectFrom(tableIn(tables, collection).name)
        .select(["id", "version", "updated_at", "updated_by"])
        .where("workspace_id", "=", workspaceId)
        .where("id", "in", own);
      const found = await rows(query, { id: "id", version: "integer", updated_at: "datetime", updated_by: "id" });
      for (const { id, version, updated_at, updated_by } of found) {
        const updated = { updatedAt: String(updated_at), updatedBy: updated_by };
        places.set(String(id), { collection, version: Number(version), updated });
      }
    }
  }
  return places;
}

/** No entry since then names the field, also none of this action, which is not written yet. */
async function stillFree({ session, history }: Restoring, lost: readonly Lost[]): Promise<readonly Lost[]> {
  if (lost.length === 0) {
    return [];
  }
  const { build, rows, workspaceId } = session;
  const query = build
    .selectFrom("sys_change")
    .select(["record", "version", "fields"])
    .where("workspace_id", "=", workspaceId)
    // What is older than every loss says nothing.
    .where("version", ">", Math.min(...lost.map(({ version }) => version)));
  const written = await rows(query.where("record", "in", [...new Set(lost.map(({ id }) => id))]), {
    ...{ record: "id", version: "integer", fields: "json" },
  } as const);
  const named = [
    ...written.map(({ record, version, fields }) => ({
      id: String(record),
      version: Number(version),
      fields: Object.keys(Object(fields)),
    })),
    ...history.runs().map(({ id, version, fields }) => ({
      id,
      version,
      fields: fields.map(({ field }) => `${field.owner}.${field.id}`),
    })),
  ];
  return lost.filter(
    ({ id, field, version }) =>
      !named.some((one) => one.id === id && one.version > version && one.fields.includes(field)),
  );
}
