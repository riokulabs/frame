// Turns a collection of a model back into what its schema file would hold, so that the checks of a file hold for it too
// (RFC 13 rule 75). Each value keeps its place. What only a model has is compared later, in model.ts.
import type { JsonPlace } from "@unpublished/contracts";
import { isSystemField, partsOfAdded } from "../merge/merge.ts";
import { listOf, shownValue } from "../shown.ts";
import { fieldTypes } from "./field-types.ts";
import type { FileCheck, Keys } from "./file-check.ts";
import { hasForm, isKey } from "./names.ts";

type Content = Readonly<Record<string, unknown>>;
export type Names = ReadonlyMap<unknown, unknown>;
/** The name of the collection with this reference. Reports one that cannot stand there. */
export type TargetName = (place: JsonPlace, ref: unknown, isGlobal: boolean) => string;
/** The names of the fields of the collection with this reference, by their IDs. */
export type FieldsAt = (ref: unknown) => FieldNames;
/** The `inverse` of a relation. In a model it stands in the collection that the relation leads to. */
export type InverseOf = (collection: Content, field: Content) => unknown;
/**
 * The names of fields as the model has them. An ID counts together with its owner, because a plugin can have added one
 * with the same ID. By the ID alone, a field is found whose owner is wrong: that is reported later, in model.ts.
 */
export interface FieldNames {
  readonly byRef: Names;
  readonly byId: Names;
}
export const noFields: FieldNames = { byRef: new Map(), byId: new Map() };
export const keyOf = (ref: { readonly owner: unknown; readonly id: unknown }) => JSON.stringify([ref.owner, ref.id]);
const nameOf = ({ byRef, byId }: FieldNames, ref: { readonly owner: string; readonly id: string }) =>
  byRef.get(keyOf(ref)) ?? byId.get(ref.id);

/** The name of a field that a plugin added: its key, an underscore and the name in its file (RFC 49 rule 8). */
export function isAddedName(name: unknown): name is string {
  const parts = typeof name === "string" ? partsOfAdded(name) : undefined;
  return parts !== undefined && isKey(parts.key) && hasForm("field", parts.own);
}

const flag = "true or false";
const ownerForm = '"app" or the key of a plugin';
export const refForm = 'an object with "owner" and "id"';

const keysWith = (needed: Keys["needed"], others: readonly string[]): Keys => ({
  needed,
  optional: Object.fromEntries(others.map((key) => [key, ""])),
});
// `needed` holds what a file may leave out. What a file needs too is reported by the checks of a file.
const ofCollection = keysWith(
  {
    owner: ownerForm,
    mode: '"normal" or "append-only"',
    extendable: flag,
    indexes: "a list of indexes",
    pointedAtBy: "a list of the relations that point to the collection",
  },
  ["id", "name", "plural", "scope", "title", "fields", "takes"],
);
const ofState = keysWith({ effects: "a list of effects" }, ["id", "name", "category"]);
const ofTransition = keysWith({ require: "a list of fields" }, ["action", "from", "to", "event"]);
const ofStateField = keysWith({ owner: ownerForm }, [
  ...["id", "name", "type", "personal", "initial", "states", "transitions"],
]);

/** Settings that are absent in a model too when no file has them (rule 65), or that depend on others. */
const mayBeAbsent = ["personal", "default", "min", "onDelete", "inverse"];

function keysOfField({ type, many }: Content): Keys {
  const { needed = {}, optional = {} } = fieldTypes.get(type) ?? {};
  const isAbsent = (key: string) =>
    mayBeAbsent.includes(key) ||
    (type === "integer" && key === "max") ||
    (type === "relation" && (key === "many" || (many === true && key !== "global")));
  const [free, always] = [
    Object.keys(optional).filter(isAbsent),
    Object.keys(optional).filter((key) => !isAbsent(key)),
  ];
  const settled = Object.fromEntries(always.map((key) => [key, optional[key]?.allowed ?? ""]));
  return keysWith({ owner: ownerForm, ...settled, ...(type === "relation" ? { global: flag } : {}) }, [
    ...["id", "name", "type"],
    ...Object.keys(needed),
    ...free,
  ]);
}

export const isObject = (value: unknown): value is Content =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isRef = (value: unknown): value is { readonly owner: string; readonly id: string } =>
  isObject(value) && typeof value.owner === "string" && typeof value.id === "string";

/** The entries that can be checked. Reports those that are absent or unknown. */
const known = (file: FileCheck, place: JsonPlace, value: Content, keys: Keys): Record<string, unknown> =>
  Object.fromEntries(file.keysOf(place, value, keys).map((key) => [key, value[key]]));

/** Changes the entry with this key, if there is one. */
const withChange = (content: Content, key: string, change: (value: unknown) => unknown): Content =>
  Object.hasOwn(content, key) ? { ...content, [key]: change(content[key]) } : content;

/** Changes each entry of a list. Anything else stays, for the checks of a file to refuse. */
const each = (change: (entry: unknown, index: number) => unknown) => (value: unknown) =>
  Array.isArray(value) ? value.map(change) : value;

const namesIn = (list: unknown, nameOf: (entry: Content, index: number) => unknown): Names =>
  new Map(
    (Array.isArray(list) ? list : []).flatMap((entry, at) => (isObject(entry) ? [[entry.id, nameOf(entry, at)]] : [])),
  );

/** A wrong name is reported where it stands, and not where something points to it. */
export function fieldNamesOf({ fields }: Content): FieldNames {
  const named = (Array.isArray(fields) ? fields : []).filter(isObject).map(({ owner, id, name }, index) => ({
    ...{ owner, id, name: hasForm("field", name) || isAddedName(name) ? name : `unnamed${index}` },
  }));
  return {
    byRef: new Map(named.map((one) => [keyOf(one), one.name])),
    // Backwards, so that a field of the owner wins: those stand first.
    byId: new Map(named.toReversed().map(({ id, name }) => [id, name])),
  };
}

/** What the file would hold. It reports to `file` what no file could show. */
export function contentFrom(
  file: FileCheck,
  value: Content,
  {
    targetName,
    fieldsAt,
    inverseOf,
  }: Pick<Around, "targetName"> & {
    readonly fieldsAt: FieldsAt;
    readonly inverseOf: InverseOf;
  },
): Content {
  const { owner, pointedAtBy: _, ...content } = known(file, [], value, ofCollection);
  if (owner !== undefined && typeof owner !== "string") {
    refuseForm(file, ["owner"], owner, ownerForm);
  }
  const names = fieldNamesOf(content);
  const nameAt = (place: JsonPlace) => (ref: unknown) => fieldName(file, place, ref, names);
  const parts = (place: JsonPlace) => each((part, at) => partName(file, [...place, at], part, names));
  return [
    ["title", nameAt(["title"])] as const,
    [
      "fields",
      each((field, at) =>
        fieldFrom(file, ["fields", at], field, {
          ...{ owner: ownerOf(value), names, targetName },
          inverseOf: (one: Content) => inverseOf(value, one),
        }),
      ),
    ] as const,
    ["indexes", each((index, at) => parts(["indexes", at])(index))] as const,
    ["takes", each(takeFrom(content.fields, names, fieldsAt))] as const,
  ].reduce((all: Content, [key, change]) => withChange(all, key, change), { format: 1, ...content });
}

function refuseForm(file: FileCheck, place: JsonPlace, value: unknown, allowed: string): void {
  const message = `${shownValue(value)} cannot stand here. It has to be ${allowed}.`;
  file.refuse("schema.invalid_value", [place], message, "write such a value.");
}

/** After a problem, a text that stands nowhere else: the place is not checked again, but its list is. */
function fieldName(file: FileCheck, place: JsonPlace, ref: unknown, names: FieldNames): unknown {
  const name = isRef(ref) ? nameOf(names, ref) : undefined;
  if (!isRef(ref)) {
    refuseForm(file, place, ref, refForm);
  } else if (name !== undefined) {
    return name;
  } else {
    const ids = [...names.byId.keys()].reverse();
    const there = ids.length === 0 ? "It has none" : `These are its fields: ${listOf(ids)}`;
    const message = `${shownValue(ref.id)} is no field of this collection. ${there}.`;
    file.refuse("schema.unknown_field", [place], message, "write the ID of a field.");
  }
  return JSON.stringify(place);
}

/** One entry of an index: a field, or one that every record has. */
function partName(file: FileCheck, place: JsonPlace, part: unknown, names: FieldNames): unknown {
  if (isObject(part) && typeof part.system === "string" && isSystemField(part.system)) {
    return part.system;
  }
  if (isObject(part) && Object.hasOwn(part, "field")) {
    return fieldName(file, place, part.field, names);
  }
  refuseForm(
    file,
    place,
    part,
    'an object with "field", or with "system" and the name of a field that every record has',
  );
  return JSON.stringify(place);
}

/** What points to no field stays as it is, and is then no name of one. */
function takeFrom(fields: unknown, names: FieldNames, fieldsAt: FieldsAt): (take: unknown) => unknown {
  const targets = namesIn(fields, ({ target }) => target);
  const nameIn = (all: FieldNames) => (ref: unknown) => (isRef(ref) ? (nameOf(all, ref) ?? ref) : ref);
  return (take) => {
    if (!isObject(take)) {
      return take;
    }
    const thing = isRef(take.thing) ? targets.get(take.thing.id) : undefined;
    const own = ["thing", "during", "amount", "value"].reduce((all, key) => withChange(all, key, nameIn(names)), take);
    return withChange(own, "of", nameIn(fieldsAt(thing)));
  };
}

interface Around {
  /** That of the collection. */
  readonly owner: string | undefined;
  readonly names: FieldNames;
  readonly targetName: TargetName;
  readonly inverseOf: (field: Content) => unknown;
}

function fieldFrom(file: FileCheck, place: JsonPlace, value: unknown, around: Around): unknown {
  if (!isObject(value)) {
    return value;
  }
  const isState = value.type === "state";
  if (!isState && !fieldTypes.has(value.type)) {
    return value; // Of a wrong type, nothing else is checked (rule 16).
  }
  const { owner: _, global, ...read } = known(file, place, value, isState ? ofStateField : keysOfField(value));
  const { names, targetName } = around;
  const content = isAdded(value, around.owner) ? withOwnName(file, place, value, read) : read;
  if (isState) {
    return stateFieldFrom(file, place, content, names);
  }
  // No file says that there are no sizes: it leaves them out.
  const { sizes, ...others } = content;
  const hasSizes = sizes !== undefined && !(Array.isArray(sizes) && sizes.length === 0);
  const inverse = value.type === "relation" ? around.inverseOf(value) : undefined;
  const whole = { ...(hasSizes ? content : others), ...(inverse !== undefined && { inverse }) };
  return withChange(whole, "target", (ref) => targetName([...place, "target"], ref, global === true));
}

/** The owner, if the name of the collection says the same (rule 38). Otherwise nobody knows whose its fields are. */
export function ownerOf({ owner, name }: Content): string | undefined {
  const dot = typeof name === "string" ? name.indexOf(".") : -1;
  const said = typeof name === "string" && dot !== -1 ? name.slice(0, dot) : "app";
  return owner === said && owner !== "core" && owner !== "sys" ? said : undefined;
}

/** Whether a plugin added this field to a collection of `owner`. One without an owner is reported as that. */
export const isAdded = (field: Content, owner: string | undefined): boolean =>
  typeof field.owner === "string" && owner !== undefined && field.owner !== owner;

/** Of an added field, the name as it stood in the file of its plugin. */
function withOwnName(file: FileCheck, place: JsonPlace, { owner, name }: Content, content: Content): Content {
  const parts = typeof name === "string" ? partsOfAdded(name) : undefined;
  const isOfPlugin = typeof owner === "string" && isKey(owner) && !["app", "core", "sys"].includes(owner);
  if (isOfPlugin && parts?.key === owner) {
    return { ...content, name: parts.own };
  }
  const message = isOfPlugin
    ? `${shownValue(name)} cannot be a field that ${shownValue(owner)} added: such a name begins with ${shownValue(`${owner}_`)}.`
    : `${shownValue(owner)} cannot add a field to the collection of somebody else.`;
  file.refuse(
    "schema.invalid_value",
    [[...place, "owner"]],
    message,
    "write the owner of the collection or of the name.",
  );
  return parts === undefined ? content : { ...content, name: parts.own };
}

function stateFieldFrom(file: FileCheck, place: JsonPlace, content: Content, fields: FieldNames): Content {
  const states = namesIn(content.states, ({ name }) => name);
  // One that is unknown stays as it is, and is then no name of a state.
  const stateName = (ref: unknown) => (isRef(ref) && states.has(ref.id) ? states.get(ref.id) : ref);
  const transition = (value: unknown, at: number) => {
    if (!isObject(value)) {
      return value;
    }
    const inside = [...place, "transitions", at];
    const required = each((ref, index) => fieldName(file, [...inside, "require", index], ref, fields));
    const copy = known(file, inside, value, ofTransition);
    return withChange(withChange(withChange(copy, "to", stateName), "from", each(stateName)), "require", required);
  };
  const state = (value: unknown, at: number) =>
    isObject(value) ? known(file, [...place, "states", at], value, ofState) : value;
  const named = withChange(withChange(content, "initial", stateName), "states", each(state));
  return withChange(named, "transitions", each(transition));
}
