// The events that an action names, each about a record that whoever emitted it may read (RFC 24 rules 43 and 55).
import type { Principal } from "@unpublished/access";
import type { Json, Ref } from "@unpublished/contracts";
import { type Collection, nameIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import type { FieldChange, RecordChange, WrittenEvent } from "../history/history.ts";
import { type Current, currentOf } from "./current.ts";
import { isReadable } from "./links.ts";
import type { Place } from "./lock.ts";
import { collectionIn, isId } from "./places.ts";
import { inReach } from "./reach.ts";
import type { NextRecord } from "./rights.ts";
import type { Emitted, Save } from "./save.ts";

/** With all that it calls. A loop with a mistake writes no endless row. */
export const mostEvents = 1000;

interface Done {
  /** By the place of the part. */
  readonly bearers: readonly (readonly Principal[])[];
  readonly runs: readonly RecordChange[];
  /** Nothing for one that is still there, or was not deleted by this action. */
  readonly deleted: (id: string) => NextRecord | undefined;
  /** Whether this action gave the record to code that runs for the same people. */
  readonly hasRead: Save["hasRead"];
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
      const why =
        "There is no such record for this event. Code that hides a record and then names it has to read it first.";
      throw new RaisedDataError("data.not_found", why);
    }
    written.push({ event, record, version, part });
  }
  return written;
}

interface Named {
  readonly collection: Collection;
  readonly id: string;
  readonly readers: readonly Principal[];
}

/**
 * The version of now, or that of its deletion, if the action itself read it for them, or if they could read it before. What it
 * points to counts as it is now, because nothing has the state before any more.
 */
async function versionOfLost(
  place: Place,
  done: Done,
  { collection, id, readers }: Named,
): Promise<number | undefined> {
  if (!isId(id)) {
    return undefined;
  }
  // The ID of a record of another collection says nothing about that one.
  const own = done.runs.filter((run) => run.id === id && isSame(run.collection, collection));
  const gone = own.length === 0 ? undefined : done.deleted(id);
  const now = gone === undefined ? await currentOf(place, collection, id) : currentIn(gone);
  if (now === undefined) {
    return undefined;
  }
  if (done.hasRead({ id, readers })) {
    return now.version;
  }
  const [first] = own;
  const updated = first?.kind === "delete" ? now.updated : first?.updated;
  // One that this action made or restored was not there before.
  if (first === undefined || updated === undefined || place.access.ruleOf(readers, `${collection.name}.read`).never) {
    return undefined;
  }
  const filled = collection.fields.map((field) => {
    const changes = own.flatMap(({ fields }) => fields).filter((one) => isSame(one.field, field));
    const last = now.values.get(field) ?? null;
    const [change] = changes;
    const value = change === undefined ? last : change.links ? linksBefore(last, changes) : change.old;
    return { name: nameIn(collection, field), field, value, isGiven: false };
  });
  const { createdAt, createdBy, version } = now;
  const system = { id, createdAt, createdBy, version: first.version - 1, ...updated };
  const before = { collection, id, wasThere: true, system, filled } as const;
  return (await isReadable(place, readers, before)) ? version : undefined;
}

/** Each change has only the links that went and those that came. So the last one is undone first. */
function linksBefore(last: Json, changes: readonly FieldChange[]): Json {
  const links = new Set(last as readonly string[] | null);
  for (const { old, now } of changes.toReversed()) {
    for (const id of now as readonly string[]) {
      links.delete(id);
    }
    for (const id of old as readonly string[]) {
      links.add(id);
    }
  }
  return [...links];
}

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;

const textOf = (value: unknown) => (typeof value === "string" ? value : null);

/** A deleted record as it was, with the version that the deletion gave it. */
function currentIn({ system, filled }: NextRecord): Omit<Current, "id" | "editVersion"> {
  const { version, createdAt, createdBy, updatedAt, updatedBy } = system;
  return {
    ...{ version: Number(version), createdAt: String(createdAt), createdBy: textOf(createdBy) },
    updated: { updatedAt: String(updatedAt), updatedBy: textOf(updatedBy) },
    values: new Map(filled.map(({ field, value }) => [field, value as Json])),
  };
}
