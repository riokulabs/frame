// Whether whoever changes a record has seen what they replace (RFC 24 rules 10 to 14).
import type { Seen } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { type Collection, nameIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { agoFrom, changedSince, type KeptFor, usuallyKept } from "../history/history.ts";
import type { Locks } from "./lock.ts";

/** The action or hook that changes something, in this try. */
export interface PartOf {
  readonly name: string;
  /** Its place in the list of the history. */
  readonly place: number;
  /** The request itself named it, and it is an action of the model. */
  readonly asked: boolean;
}

/** Which records of one try were locked before the code last read them. The ID is enough: no two records share one. */
export interface Sightings {
  /** Gives the time before the locks of a `load`. */
  readonly now: () => number;
  /** The same locks, of which each is remembered. */
  noting(locks: Locks): Locks;
  /** Step 9 of RFC 23 counts as reading for the part that begins next. */
  loaded(ids: readonly string[], since: number): void;
  began(part: PartOf): void;
  read(part: PartOf, id: string): void;
  /** Code got this version of a record, by whatever way. */
  saw(part: PartOf, id: string, version: number): void;
  /** The action itself changed it, so whoever saw it before knows what it is now. */
  changed(id: string, from: number, to: number): void;
  /** What each part that saw this record saw last. */
  versionsOf(id: string): readonly number[];
  /** The places of the parts that got this record. */
  readersOf(id: string): readonly number[];
  /** Rule 14: nobody can have changed what this part saw. */
  isSafe(part: PartOf, id: string, right: string): boolean;
}

export function sightings(): Sightings {
  let time = 0;
  const lockedAt = new Map<string, number>();
  /** By the place of a part, when it last read each record. */
  const reads = new Map<number, Map<string, number>>();
  let next: { readonly ids: readonly string[]; readonly since: number } = { ids: [], since: 0 };
  /** Those that were locked only for this part. */
  const fresh = new Map<number, ReadonlySet<string>>();
  /** By the ID of a record, and then by the place of a part. */
  const versions = new Map<string, Map<number, number>>();
  const lockOf = (id: string) => lockedAt.get(id) ?? Number.POSITIVE_INFINITY;
  return {
    now: () => time,
    noting: (locks) => async (wanted, version) => {
      const ids = await locks(wanted, version);
      time += 1;
      for (const id of ids) {
        lockedAt.set(id, time);
      }
      return ids;
    },
    loaded(ids, since) {
      next = { ids, since };
    },
    began({ place }) {
      time += 1;
      reads.set(place, new Map(next.ids.map((id) => [id, time])));
      fresh.set(place, new Set(next.ids.filter((id) => lockOf(id) > next.since)));
      next = { ids: [], since: time };
    },
    read({ place }, id) {
      time += 1;
      reads.get(place)?.set(id, time);
    },
    saw({ place }, id, version) {
      versions.set(id, (versions.get(id) ?? new Map<number, number>()).set(place, version));
    },
    changed(id, from, to) {
      const seen = versions.get(id) ?? new Map<number, number>();
      for (const [place, version] of seen) {
        if (version === from) {
          seen.set(place, to);
        }
      }
    },
    versionsOf: (id) => [...(versions.get(id)?.values() ?? [])],
    readersOf: (id) => [...(versions.get(id)?.keys() ?? [])],
    isSafe({ place, name, asked }, id, right) {
      if (asked) {
        return false; // Whoever asked saw the record earlier.
      }
      if (name !== right) {
        return (reads.get(place)?.get(id) ?? -1) >= lockOf(id);
      }
      // An action of the model has no code. What counts is what the code that called it saw, and nobody says who that was.
      const isStale = [...reads.values()].some((own) => (own.get(id) ?? Number.POSITIVE_INFINITY) < lockOf(id));
      return lockedAt.has(id) && fresh.get(place)?.has(id) !== true && !isStale;
    },
  };
}

export const hasVersion = ({ version, expectedEditVersion }: Seen): boolean =>
  version !== undefined || expectedEditVersion !== undefined;

export const versionNeeded = () =>
  new RaisedDataError("data.version_required", "This replaces a value, so it needs the version that you have seen.");

interface Current {
  readonly id: string;
  readonly version: number;
  readonly editVersion: number;
}

/** The name of a field by its owner and ID, for whoever may not read those in `restricted`. */
export function openNames(collection: Collection, restricted: ReadonlySet<string>) {
  const names = new Map(collection.fields.map((field) => [`${field.owner}.${field.id}`, nameIn(collection, field)]));
  return (field: string): string | undefined => {
    const name = names.get(field);
    return name === undefined || restricted.has(name) ? undefined : name;
  };
}

export const versionConflict = (version: number, changed: readonly string[]) =>
  new RaisedDataError("data.version_conflict", "This record was changed after you read it.", [], { version, changed });

interface Checking {
  readonly session: Session;
  readonly head: { readonly now: string };
  readonly keptFor?: KeptFor | undefined;
}

/** `nameOf` gives nothing for a field that somebody may not read, or that the model does not have. */
export async function checkSeen(
  { session, head, keptFor = usuallyKept }: Checking,
  { id, version, editVersion }: Current,
  seen: Seen,
  nameOf: (field: string) => string | undefined,
): Promise<void> {
  const { version: whole = version, expectedEditVersion: edit = version } = seen;
  if (whole === version && edit >= editVersion && edit <= version) {
    return;
  }
  const since = Math.min(whole, edit);
  const fields = Number.isSafeInteger(since)
    ? await changedSince(session, id, since, agoFrom(head.now, keptFor.entriesMs))
    : [];
  const changed = fields.flatMap((field) => nameOf(field) ?? []).toSorted();
  throw versionConflict(version, changed);
}
