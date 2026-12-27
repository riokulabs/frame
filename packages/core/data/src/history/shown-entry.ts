// What of an entry somebody may see (RFC 25 rules 31 to 35, 49, 50, 56 and 57). It reads nothing.
import type { Asker } from "@unpublished/access";
import type { Author, HistoryEntry, HistoryField, Json, Ref, Unavailable } from "@unpublished/contracts";
import { type AnyCollection, type Field, nameIn, pointsToSeveral } from "@unpublished/schema";
import { stateOf } from "../find/find.ts";
import type { Kept } from "./hash.ts";
import { form } from "./write-history.ts";

interface StoredPart {
  readonly name: string;
  readonly by?: Asker;
  /** The place of the part that caused this one. */
  readonly causedBy?: number;
}
/** A row of `sys_change`, with that of its commit. */
export interface StoredEntry {
  readonly at: string;
  readonly version: number;
  readonly kind: HistoryEntry["kind"];
  /** The owner and the ID of each field, with a dot. */
  readonly keys: readonly string[];
  readonly cause: HistoryEntry["cause"];
  readonly parts: readonly StoredPart[];
  /** The place of the part that made it. */
  readonly part: number;
  readonly form: number;
}
/** By their keys, as `sys_change_values` has them. */
export type StoredValues = Readonly<Record<string, readonly [old: Kept, now: Kept, salt: string]>>;

interface Known {
  /** Absent for the roles and the tokens of a member, which no field holds. */
  readonly field?: Field;
  readonly name: string;
  readonly isHidden: boolean;
}

/** What this reader may see of the past of a record. */
export interface Reader {
  readonly isAppendOnly: boolean;
  /** Each field of the model, and what a member has besides, by its key. */
  readonly fields: ReadonlyMap<string, Known>;
  /** The record as it is now, by the names of the fields. */
  readonly record: Readonly<Record<string, unknown>>;
}

const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

/**
 * `record` holds what the reader may see, and under `restricted` the names of all that they may not. `besides` is what a
 * member has that is no field, each with whether it is hidden: then nothing says that it is there.
 */
export function readerOf(
  collection: AnyCollection & { readonly mode?: string },
  record: Reader["record"],
  besides: Readonly<Record<string, boolean>> = {},
): Reader {
  const restricted = new Set(record["restricted"] as readonly string[] | undefined);
  const fields = collection.fields.map((field: Field) => {
    const name = nameIn(collection, field);
    return [keyOf(field), { field, name, isHidden: restricted.has(name) }] as const;
  });
  const others = Object.entries(besides).map(([name, isHidden]) => [name, { name, isHidden }] as const);
  return {
    ...{ isAppendOnly: collection.mode === "append-only", record },
    fields: new Map<string, Known>([...fields, ...others]),
  };
}

/** The keys that the reader may see. `other`: something is in it that nobody here knows, so nobody knows who may see it. */
export interface Visible {
  readonly entry: StoredEntry;
  readonly keys: readonly string[];
  readonly other: boolean;
}

/** Nothing for an entry of which nothing would be left. */
export function visibleIn({ fields }: Reader, entry: StoredEntry): Visible | undefined {
  if (entry.form > form) {
    return { entry, keys: [], other: true };
  }
  // In the order of the schema file. PostgreSQL has another one than MariaDB.
  const keys = [...fields].flatMap(([key, { isHidden }]) => (!isHidden && entry.keys.includes(key) ? [key] : []));
  const other = entry.keys.some((key) => !fields.has(key));
  return entry.kind === "update" && keys.length === 0 && !other ? undefined : { entry, keys, other };
}

/** A record that a value points to. */
export interface Target {
  readonly collection: Ref;
  readonly id: string;
}

/** Those of the fields that the reader may see. */
export function targetsIn({ fields }: Reader, { keys }: Visible, values: StoredValues | undefined): Target[] {
  return keys.flatMap((key) => {
    const field = fields.get(key)?.field;
    const [old, now] = values?.[key] ?? [];
    return field?.type !== "relation"
      ? []
      : [old, now]
          .map(keptIn)
          .flatMap((kept) => (Array.isArray(kept) ? kept : [kept]))
          .flatMap((id) => (typeof id === "string" ? [{ collection: field.target, id }] : []));
  });
}

const keptIn = (kept: Kept | undefined): Json | undefined =>
  kept !== undefined && "value" in kept ? kept.value : undefined;

/**
 * The entry of a record that never changes has no values, so those of the record are given. What a migration did to it
 * later is not kept.
 */
function madeWith(record: Reader["record"], field: Field | undefined, name: string): HistoryField {
  if (field === undefined || !pointsToSeveral(field)) {
    return { field: name, old: null, new: (record[name] ?? null) as Json };
  }
  const more = (record["moreHidden"] ?? []) as readonly string[];
  const added = (record[name] ?? []) as readonly string[];
  return { field: name, added, removed: [], ...(more.includes(name) && { unavailable: true }) };
}

/** What an entry of this kind says of one field that the reader may see. */
function shownField(
  reader: Reader,
  kind: StoredEntry["kind"],
  key: string,
  values: StoredValues | undefined,
  isThere: (target: Target) => boolean,
): HistoryField {
  const { field, name } = reader.fields.get(key) ?? {};
  if (name === undefined) {
    throw new TypeError("Only what is known can be seen.");
  }
  if (reader.isAppendOnly && kind === "create") {
    return madeWith(reader.record, field, name);
  }
  const [before, after] = values?.[key] ?? [];
  const [old, now] = [keptIn(before), keptIn(after)];
  if (old === undefined || now === undefined) {
    return { field: name };
  }
  return field !== undefined && pointsToSeveral(field)
    ? { field: name, ...shownLinks(field.target, old, now, isThere) }
    : { field: name, old: shownValue(field, old, isThere), new: shownValue(field, now, isThere) };
}

/** `isThere` says of a target whether the reader may read it. */
export function shownEntry(
  reader: Reader,
  { entry, keys, other }: Visible,
  values: StoredValues | undefined,
  isThere: (target: Target) => boolean,
): HistoryEntry {
  const fields = keys.map((key) => shownField(reader, entry.kind, key, values, isThere));
  const { at, version, kind, cause, parts, part } = entry;
  const made = parts[part];
  if (made === undefined) {
    throw new TypeError("An entry names a part that its commit does not have.");
  }
  const causedBy = made.causedBy === undefined ? undefined : parts[made.causedBy];
  return {
    ...{ at, version, kind, ...madeBy(made), cause },
    ...(causedBy !== undefined && { causedBy: { ...madeBy(causedBy), cause } }),
    ...(other && { other }),
    kept: fields.every((one) => "old" in one || "added" in one),
    fields,
  };
}

/** One mark for both lists, whatever is missing in them. */
function shownLinks(collection: Ref, old: Json, now: Json, isThere: (target: Target) => boolean) {
  const [gone, come] = [old, now].map((ids) => (Array.isArray(ids) ? (ids as readonly string[]) : []));
  const seen = (ids: readonly string[] = []) => ids.filter((id) => isThere({ collection, id }));
  const [added, removed] = [seen(come), seen(gone)];
  const isMissing = added.length < (come?.length ?? 0) || removed.length < (gone?.length ?? 0);
  return { added, removed, ...(isMissing && { unavailable: true as const }) };
}

/** Those that fit on one page by the IDs in them. Only what the reader gets counts, so nothing tells how much is hidden. */
export function withinPage(entries: readonly HistoryEntry[], most: number): readonly HistoryEntry[] {
  let given = 0;
  const end = entries.findIndex(({ fields }, place) => {
    given += fields.reduce((sum, { added = [], removed = [] }) => sum + added.length + removed.length, 0);
    return place > 0 && given > most;
  });
  return end === -1 ? entries : entries.slice(0, end);
}

function shownValue(field: Field | undefined, value: Json, isThere: (target: Target) => boolean): Json | Unavailable {
  switch (field?.type) {
    case "state":
      return stateOf(field, value as string | null);
    case "relation":
      return value === null || isThere({ collection: field.target, id: String(value) }) ? value : { unavailable: true };
    default:
      return value;
  }
}

const madeBy = ({ name, by }: StoredPart) => ({ action: name, ...(by !== undefined && { by: authorOf(by) }) });

/** Each part by its name, so that nothing goes out only because it is stored. */
function authorOf(by: Asker): Author {
  switch (by.kind) {
    case "member":
      return { kind: "member", member: by.member };
    case "token":
      return { kind: "token", token: by.token, member: by.member };
    case "agent":
      return { kind: "agent", agents: [...by.agents], member: by.member };
    case "service":
      return { kind: "service", service: by.service, ...(by.token !== undefined && { token: by.token }) };
    case "system":
      return { kind: "system" };
  }
}
