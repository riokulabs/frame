// Checks each collection of a model by itself, as if it stood in a schema file (RFC 13 rules 38, 43 and 75).
import type { JsonPlace } from "@unpublished/contracts";
import { type CollectionFile, coreMember, type Found, type Target } from "../merge/merge.ts";
import type { SchemaProblem } from "../problem.ts";
import { shownValue } from "../shown.ts";
import { checkCollection } from "./collection.ts";
import { FileCheck } from "./file-check.ts";
import {
  contentFrom,
  type FieldNames,
  fieldNamesOf,
  type InverseOf,
  isObject,
  isRef,
  keyOf,
  noFields,
  refForm,
  type TargetName,
} from "./from-model.ts";
import { canBeInIndex, checkAdded, fileFrom } from "./model-added.ts";
import { modelPlace } from "./model-place.ts";
import { hasForm, isId, isKey } from "./names.ts";
import { plainCopy } from "./plain-copy.ts";

/** A collection of the model or a further one, and where it stands. */
export interface Entry {
  readonly isFurther: boolean;
  readonly place: JsonPlace;
  readonly value: unknown;
}
interface ReadEntry {
  readonly entry: Entry;
  readonly file: CollectionFile;
}
export interface EntriesRead {
  readonly files: readonly ReadEntry[];
  /** What further collections point to although it is gone, by the name that it has in `files`. */
  readonly missing: ReadonlyMap<string, Target>;
  readonly problems: readonly SchemaProblem[];
}

/** No collection can have such a name, so it never hides one. */
const nameless = "sys.removed";

type Known = ReadonlyMap<string, { readonly isFurther: boolean; readonly name: unknown; readonly fields: FieldNames }>;

/** What a relation in one collection points to, by name. Reports to `check` what no such relation can point to. */
function targetNames(check: FileCheck, isFurther: boolean, known: Known, missing: Map<string, Target>): TargetName {
  return (place, ref, isGlobal) => {
    if (!isRef(ref)) {
      check.refuse("schema.invalid_value", [place], `${shownValue(ref)} is not ${refForm}.`, "write such an object.");
      return nameless;
    }
    const target = known.get(keyOf(ref));
    // A collection that is gone had an owner and an ID that could exist.
    if (target === undefined && isFurther && isKey(ref.owner) && isId("col", ref.id)) {
      const name = `${nameless}${missing.size}`;
      missing.set(name, { ref: { owner: ref.owner, id: ref.id }, scope: isGlobal ? "global" : "workspace" });
      return name;
    }
    if (target === undefined || (target.isFurther && !isFurther)) {
      const what = target === undefined ? "is no collection of this model" : "is only a further collection";
      const message = `${shownValue(ref.id)} of ${shownValue(ref.owner)} ${what}.`;
      const fix = "write the owner and ID of a collection of the model.";
      check.refuse("schema.unknown_collection", [place], message, fix);
      return nameless;
    }
    // A wrong name is reported where it stands, and not here.
    const { name } = target;
    return typeof name === "string" && hasForm("collection", name.slice(name.indexOf(".") + 1)) ? name : nameless;
  };
}

/** Checks all of them, and gives them as the files that they could have come from. */
export function readEntries(entries: readonly Entry[]): EntriesRead {
  const known: Known = new Map([
    [keyOf(coreMember), { isFurther: false, name: coreMember.name as unknown, fields: noFields }],
    // Backwards, so that one of the model wins over a further one with the same ID, which is refused later.
    ...entries
      .toReversed()
      .flatMap(({ isFurther, value }) =>
        isObject(value)
          ? [
              [
                keyOf({ owner: value.owner, id: value.id }),
                { isFurther, name: value.name, fields: fieldNamesOf(value) },
              ] as const,
            ]
          : [],
      ),
  ]);
  const fieldsAt = (ref: unknown): FieldNames => (isRef(ref) ? known.get(keyOf(ref))?.fields : undefined) ?? noFields;
  const inverseOf = inversesIn(entries);
  const missing = new Map<string, Target>();
  const read: { entry: Entry; owner: string; path: string; value: Content; content: Content }[] = [];
  const problems: SchemaProblem[] = [];
  for (const [index, entry] of entries.entries()) {
    const { value, isFurther } = entry;
    // The number leads from a problem back to its entry.
    const path = String(index).padStart(9, "0");
    const check = new FileCheck(path, contentOf(value), modelPlace);
    if (isObject(value)) {
      const content = contentFrom(check, value, {
        ...{ targetName: targetNames(check, isFurther, known, missing), fieldsAt, inverseOf },
      });
      checkAdded(check, value, content);
      checkCollection(check, content, canBeInIndex);
      checkOwner(check, value);
      read.push({ entry, owner: value.owner as string, path, value, content });
    } else {
      check.refuse("schema.invalid_value", [[]], `${shownValue(value)} is no collection.`, "write an object.");
    }
    for (const problem of check.finish()) {
      problems.push(placed(problem, entries));
    }
  }
  // Only what is right by itself has the form of a file.
  const files = problems.length > 0 ? [] : read.map(({ entry, ...from }) => ({ entry, file: fileFrom(from) }));
  return { files, missing, problems };
}

type Content = Readonly<Record<string, unknown>>;

const keyOfRelation = (collection: unknown, field: unknown) =>
  isRef(collection) && isRef(field) ? `${keyOf(collection)} ${keyOf(field)}` : undefined;

/** From the lists of what points to each collection. What has another form there is found when the models are compared. */
function inversesIn(entries: readonly Entry[]): InverseOf {
  const named = entries.flatMap(({ value }) =>
    (isObject(value) && Array.isArray(value.pointedAtBy) ? value.pointedAtBy : []).flatMap((from: unknown) =>
      isObject(from) && from.inverse !== undefined
        ? [[keyOfRelation(from.collection, from.field), from.inverse] as const]
        : [],
    ),
  );
  const all = new Map(named);
  return (collection, field) => {
    const key = keyOfRelation(collection, field);
    return key === undefined ? undefined : all.get(key);
  };
}

function contentOf(value: unknown): ConstructorParameters<typeof FileCheck>[1] {
  const copy = plainCopy(value);
  return { value: isObject(value) ? { ...value } : {}, places: "refused" in copy ? [] : copy.places, repeated: [] };
}

/** The name says whose the collection is (rule 38). */
function checkOwner(check: FileCheck, { owner, name }: Readonly<Record<string, unknown>>): void {
  if (typeof owner !== "string" || typeof name !== "string" || check.isClosed(["name"]) || check.isClosed(["owner"])) {
    return;
  }
  const dot = name.indexOf(".");
  if ((dot === -1 ? "app" : name.slice(0, dot)) !== owner || (dot !== -1 && owner === "app")) {
    const message = `${shownValue(name)} cannot be a collection of ${shownValue(owner)}.`;
    check.refuse(
      "schema.wrong_owner",
      [["name"]],
      message,
      "begin it with the owner and a dot, or for the app without.",
    );
  }
}

/** Names in the app that are the key of a plugin with a collection or a field in the model (rule 43). */
export function takenKeys(files: readonly ReadEntry[]): Found[] {
  const own = files.filter(({ entry }) => !entry.isFurther).map(({ file }) => file);
  const owners = own.flatMap(({ owner, added }) => [owner, ...(added?.fields ?? []).map((field) => field.owner)]);
  const keys = new Set(owners.filter((owner) => owner !== "app"));
  const names = own
    .filter(({ owner }) => owner === "app")
    .flatMap((file) =>
      (["name", "plural"] as const).map((key) => ({ name: file.content[key], at: { file, place: [key] } })),
    )
    .filter(({ name }) => keys.has(name));
  return [...Map.groupBy(names, ({ name }) => name)].flatMap(([name, same]): Found[] => {
    const [first, ...others] = same.map(({ at }) => at);
    const message = `${shownValue(name)} is a name in the app and the key of a plugin. Nobody could tell them apart.`;
    const fix = "choose another name in the app.";
    return first === undefined ? [] : [{ code: "schema.duplicate_name", where: [first, ...others], message, fix }];
  });
}

/** The problem with its places in the whole value, and not in an entry (rule 76). */
export function placed(problem: SchemaProblem, entries: readonly Entry[]): SchemaProblem {
  const where = problem.where.map(({ file, place = "" }) => {
    const entry = modelPlace(entries[Number(file)]?.place ?? []);
    return { place: `${entry}${place === "" || place.startsWith("[") ? "" : "."}${place}` };
  });
  return { ...problem, where };
}
