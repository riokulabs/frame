// Collects what each part of an action changes, for the history (RFC 24 rules 35 and 36).
import type { Json, Ref } from "@unpublished/contracts";
import { type Collection, plainForm } from "@unpublished/schema";

/** Both values in the form in which the column gives them back, so that the entries of a record join up. */
export interface FieldChange {
  readonly field: Ref;
  readonly old: Json;
  readonly now: Json;
  /** It counts as changed also with the same value, because somebody may not read it (rule 16). */
  readonly counts?: boolean;
  /** Of a field with several links: `old` has those that went, and `now` those that came. */
  readonly links?: true;
  /** A whole list was given, so what was linked before is no longer what somebody wants. */
  readonly whole?: true;
}

export interface RecordChange {
  readonly collection: Pick<Collection, "owner" | "id" | "mode">;
  readonly id: string;
  readonly kind: "create" | "update" | "delete" | "restore";
  /** The version that came out. */
  readonly version: number;
  /** The place of the part that made it. */
  readonly part: number;
  readonly fields: readonly FieldChange[];
  /** When and by whom it was changed last before that. The history does not have it. */
  readonly updated?: { readonly updatedAt: string; readonly updatedBy: string | null };
  /** Only a link came back, because its target was restored. The history does not have it. */
  readonly isLinkedAgain?: true;
}

export interface Collected {
  add(change: RecordChange): void;
  /** The place of the part that changed this record last. */
  lastPart(id: string): number | undefined;
  /** One for each run of changes to a record by one part, in order. Each has only the fields that differ in the end. */
  runs(): readonly RecordChange[];
}

export function collect(): Collected {
  const runs: RecordChange[] = [];
  /** By the ID of a record, which no other record has, the place of its last run. */
  const last = new Map<string, number>();
  const runOf = (id: string) => runs[last.get(id) ?? -1];
  return {
    lastPart: (id) => runOf(id)?.part,
    add(change) {
      const place = last.get(change.id);
      const before = runOf(change.id);
      // A deletion is an entry of its own, and so is coming back.
      const isOwn = change.kind === "delete" || change.kind === "restore";
      if (place !== undefined && before?.part === change.part && !isOwn) {
        runs[place] = joined(before, change);
      } else {
        last.set(change.id, runs.push(change) - 1);
      }
    },
    runs: () => runs.map((run) => ({ ...run, fields: run.fields.filter(isChanged) })),
  };
}

/** From the values before the first change to those after the last. A new record stays one. */
function joined(before: RecordChange, change: RecordChange): RecordChange {
  const fields = new Map(before.fields.map((one) => [keyOf(one), one]));
  for (const one of change.fields) {
    const first = fields.get(keyOf(one)) ?? one;
    fields.set(keyOf(one), {
      ...(one.links ? joinedLinks(first, one) : { ...one, old: first.old }),
      counts: first.counts === true || one.counts === true,
    });
  }
  const { isLinkedAgain, ...rest } = before;
  const isOnlyLink = isLinkedAgain === true && change.isLinkedAgain === true;
  return { ...rest, version: change.version, fields: [...fields.values()], ...(isOnlyLink && { isLinkedAgain }) };
}

/** One that came and went again is in neither list. */
function joinedLinks(first: FieldChange, last: FieldChange): FieldChange {
  if (first === last) {
    return last;
  }
  const without = (list: Json, other: Json) => {
    const others = new Set(other as readonly string[]);
    return (list as readonly string[]).filter((id) => !others.has(id));
  };
  return {
    ...last,
    old: [...without(first.old, last.now), ...without(last.old, first.now)].sort(),
    now: [...without(first.now, last.old), ...without(last.now, first.old)].sort(),
    ...((first.whole ?? last.whole) && { whole: true }),
  };
}

const isChanged = ({ old, now, counts }: FieldChange) => counts === true || plainForm(old) !== plainForm(now);
const keyOf = ({ field: { owner, id } }: FieldChange) => `${owner}.${id}`;
