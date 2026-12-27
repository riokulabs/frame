// The events that an action names, each about a record that whoever emitted it may read (RFC 24 rules 43 and 55).
import type { Principal } from "@unpublished/access";
import { type Collection, nameIn } from "@unpublished/schema";
import { notFound } from "../error.ts";
import type { RecordChange, WrittenEvent } from "../history/history.ts";
import { currentOf } from "./current.ts";
import { isReadable } from "./links.ts";
import type { Place } from "./lock.ts";
import { collectionIn, isId } from "./places.ts";
import { inReach } from "./reach.ts";
import type { Emitted } from "./save.ts";

/** With all that it calls. A loop with a mistake writes no endless row. */
export const mostEvents = 1000;

interface Done {
  /** By the place of the part. */
  readonly bearers: readonly (readonly Principal[])[];
  readonly runs: readonly RecordChange[];
}

/** Gives them as they are written. One that is hidden, unknown or of another collection gives the same refusal. */
export async function eventsOf(place: Place, done: Done, emitted: readonly Emitted[]): Promise<WrittenEvent[]> {
  const named = emitted.map(({ name, record, part }) => {
    const readers = done.bearers[part];
    if (typeof record !== "string" || readers === undefined) {
      throw new TypeError("An event is about the ID of a record, and comes from a part of the action.");
    }
    return { collection: collectionIn(place.model, name.slice(0, name.lastIndexOf("."))), id: record, readers };
  });
  const versions = await inReach(
    place.session,
    place,
    named.map((one) => ({ ...one, collection: one.collection.name })),
  );
  const written: WrittenEvent[] = [];
  for (const [index, { name: event, record, part }] of emitted.entries()) {
    const one = named[index];
    const version = versions.get(index) ?? (one && (await versionOfLost(place, done, one)));
    if (version === undefined) {
      throw notFound();
    }
    written.push({ event, record, version, part });
  }
  return written;
}

/** The version of now, if they could read the record before this action. What it points to counts as it is now. */
async function versionOfLost(
  place: Place,
  { runs }: Done,
  {
    collection,
    id,
    readers,
  }: { readonly collection: Collection; readonly id: string; readonly readers: readonly Principal[] },
): Promise<number | undefined> {
  const own = runs.filter((run) => run.id === id);
  const [first] = own;
  // The ID of a record of another collection says nothing about that one. One that this action made has no `updated`.
  const isOwn = own.some((run) => run.collection.owner === collection.owner && run.collection.id === collection.id);
  if (
    !isId(id) ||
    first?.updated === undefined ||
    !isOwn ||
    place.access.ruleOf(readers, `${collection.name}.read`).never
  ) {
    return undefined;
  }
  const now = await currentOf(place, collection, id);
  if (now === undefined) {
    return undefined;
  }
  const filled = collection.fields.map((field) => {
    const changes = own.flatMap(({ fields }) => fields);
    const change = changes.find((change) => change.field.owner === field.owner && change.field.id === field.id);
    // Of several links, the entry has only those that went, and no rule asks for them.
    const value = change === undefined || change.links ? (now.values.get(field) ?? null) : change.old;
    return { name: nameIn(collection, field), field, value, isGiven: false };
  });
  const { createdAt, createdBy, version } = now;
  const system = { id, createdAt, createdBy, version: first.version - 1, ...first.updated };
  const before = { collection, id, wasThere: true, system, filled } as const;
  return (await isReadable(place, readers, before)) ? version : undefined;
}
