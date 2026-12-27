// The records that the input of an action names (RFC 23 rules 11 to 13 and 15).
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Checked } from "@unpublished/contracts";
import { DataError, type NamedRecord, type RecordStore, type Save } from "@unpublished/data";
import { type ActionFailure, failure } from "./answer.ts";

/** One record, and where the input names it: "customer", "devices[1]" or "devices.add[1]". */
export interface Name {
  readonly field: string;
  readonly place: string;
  readonly collection: string;
  readonly id: string;
  readonly asRole: boolean;
}

/**
 * `values` have to come from `checkInput`. An ID without a collection is that of a token, which is no record, and one that
 * is `new` is no record yet.
 */
export const namesIn = (action: Pick<CatalogAction, "input">, values: Checked["values"]): readonly Name[] =>
  Object.entries(action.input).flatMap(([field, { type, settings }]) =>
    type === "id" && settings.collection !== undefined && settings.new !== true
      ? idsIn(values[field], field).map(([place, id]) => ({
          ...{ field, place, id },
          collection: String(settings.collection),
          asRole: settings.asRole === true,
        }))
      : [],
  );

/** A field for several takes a list, or an object with `add` and `remove` (RFC 14 rule 71). */
function idsIn(value: unknown, place: string): (readonly [place: string, id: string])[] {
  if (typeof value === "string") {
    return [[place, value]];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => idsIn(entry, `${place}[${index}]`));
  }
  return Object.entries(value ?? {}).flatMap(([part, list]) => idsIn(list, `${place}.${part}`));
}

/** Whose rights count for what the code of an action does (rule 2). */
export function bearersOf(
  { runsAs, heldTo }: Pick<CatalogAction, "runsAs" | "heldTo">,
  asking: readonly Principal[],
): readonly Principal[] {
  const role = runsAs ?? heldTo;
  const ofRole = role === undefined ? [] : [{ kind: "system", roles: [role] } as const];
  if (runsAs !== undefined) {
    return ofRole;
  }
  // Nobody is left if their access ended meanwhile. The role of the plugin alone would then do what they may not.
  return asking.length === 0 ? [] : [...asking, ...ofRole];
}

/** `asking` has to be allowed to read each record, or the role of the action where the definition says `asRole`. */
export function readBy(
  names: readonly Name[],
  action: Pick<CatalogAction, "runsAs">,
  asking: readonly Principal[],
): readonly NamedRecord[] {
  const role = bearersOf(action, asking);
  return names.map(({ collection, id, asRole }) => ({ collection, id, readers: asRole ? role : asking }));
}

/** What an action restores stands in the trash. Looking for it anywhere else would always say that it is not there. */
export const fromTrash = (
  records: readonly NamedRecord[],
  names: readonly Name[],
  action: CatalogAction,
  now: string,
): readonly NamedRecord[] =>
  isRestore(action)
    ? records.map((record, index) => (names[index]?.field === action.target ? { ...record, restoredAt: now } : record))
    : records;

/** The action of the model that brings a record back. */
export const isRestore = ({ source, restores = [] }: Partial<Pick<CatalogAction, "source" | "restores">>): boolean =>
  source === "collection" && restores.length > 0;

/** Step 5. The answer is the same for a hidden record, a deleted one, and an ID that nobody has. */
export async function missingFrom(
  data: Pick<RecordStore, "missing">,
  workspaceId: string,
  names: readonly Name[],
  records: readonly NamedRecord[],
): Promise<ActionFailure | undefined> {
  if (records.length === 0) {
    return undefined;
  }
  const places = new Set(await data.missing(workspaceId, records));
  const gone = names.filter((_, index) => places.has(index));
  if (gone.length === 0) {
    return undefined;
  }
  return failure("data.not_found", {
    message: `There is no such record, or you may not see it: ${gone.map(({ place }) => place).join(", ")}.`,
    fields: [...new Set(gone.map(({ field }) => field))],
  });
}

/** A record was there in step 5, and is not any more. */
export class Hidden extends Error {
  readonly records: readonly NamedRecord[];

  constructor(records: readonly NamedRecord[]) {
    super("data.not_found");
    this.records = records;
  }
}

/** The conditions of the right to an action from code hold for its target, with the rights of whoever asked (rule 6). */
export const withTarget = (
  records: readonly NamedRecord[],
  names: readonly Name[],
  { name, source, target }: CatalogAction,
  asking: readonly Principal[],
): readonly NamedRecord[] =>
  records.map((record, index) =>
    source === "code" && target !== undefined && names[index]?.field === target
      ? { ...record, action: { name, askers: asking } }
      : record,
  );

/** Step 9. `areFound`: step 5 has found them in this same transaction. */
export async function loadNamed(save: Save, records: readonly NamedRecord[], areFound = false): Promise<void> {
  if (records.length === 0) {
    return;
  }
  try {
    await save.load(records, { areFound });
  } catch (error) {
    throw error instanceof DataError && error.code === "data.not_found" ? new Hidden(records) : error;
  }
}
