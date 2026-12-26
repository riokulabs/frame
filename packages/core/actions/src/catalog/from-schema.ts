// The actions that follow from the model (RFC 14 rules 13 to 16, 31, 34, 35, 51, 52, 59 to 61, 66
// and 67).
import type { CatalogAction, CatalogField } from "@unpublished/contracts";
import { type Collection, type Field, type Model, nameIn, type Ref, type Transition } from "@unpublished/schema";

type StateField = Extract<Field, { type: "state" }>;
/** A field whose value a caller can give. */
type Settable = Exclude<Field, { type: "number" | "state" }>;
type Fields = Record<string, CatalogField>;
type NameOf = (collection: Ref) => string;

const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], calls: [], emits: [], rounds: {} };

/** In the order of the model. Those for the collections of the core are in `actionsOfCore`. */
export function actionsFromSchema(model: Model): CatalogAction[] {
  const nameOf = namesOf(model);
  return model.collections.flatMap((collection) => actionsOf(collection, nameOf));
}

/** A member can only be changed: nobody creates, deletes or restores one like a record (RFC 50 rules 10 and 13). */
export const actionsOfCore = (model: Model): CatalogAction[] =>
  model.core.map((collection) => updateOf(collection, namesOf(model)));

/** The fields of a record, by their names in a question. Those that every record has are not among them. */
export function recordFields(model: Model, collection: Collection): Fields {
  const nameOf = namesOf(model);
  const inRecord = (field: Field): CatalogField => {
    if (field.type === "number") {
      return always("number", {});
    }
    return field.type === "state"
      ? always("state", stateSettings(collection, field))
      : {
          type: typeOf(field),
          settings: settingsOf(field, nameOf),
          ...{ required: isRequired(field), nullable: isNullable(field), notEmpty: false },
        };
  };
  return Object.fromEntries(collection.fields.map((field) => [nameIn(collection, field), inRecord(field)]));
}

function namesOf(model: Model): NameOf {
  const keyOf = ({ owner, id }: Ref) => `${owner}:${id}`;
  const names = new Map([...model.collections, ...model.core].map((entry) => [keyOf(entry), entry.name]));
  return (collection) => {
    const name = names.get(keyOf(collection));
    if (name === undefined) {
      throw new TypeError(`The model has no collection ${keyOf(collection)}.`);
    }
    return name;
  };
}

function actionsOf(collection: Collection, nameOf: NameOf): CatalogAction[] {
  const create = createOf(collection, nameOf);
  if (collection.mode === "append-only") {
    return [create];
  }
  const transitions = collection.fields
    .filter((field) => field.type === "state")
    .flatMap((field) => field.transitions.map((transition) => transitionOf(collection, field, transition, nameOf)));
  return [create, updateOf(collection, nameOf), deleteOf(collection), restoreOf(collection), ...transitions];
}

function usual({ name, owner, scope }: Collection, verb: string) {
  const isGlobal = scope === "global";
  return {
    ...nothing,
    name: `${name}.${verb}`,
    owner,
    version: 1,
    systemWorkspaceOnly: isGlobal,
    permissions: [`${name}.${verb}`],
    // A global record is there for every workspace (rule 51).
    risk: isGlobal ? "risky" : "low",
  } as const;
}

const settable = ({ fields }: Collection): Settable[] =>
  fields.filter((field) => field.type !== "number" && field.type !== "state");

/** Whether it holds several links or files. */
const holdsSeveral = (field: Settable): boolean => "many" in field && field.many;
/** No field with several is required (S-054.1, S-058.1). */
const isRequired = (field: Settable): boolean => "required" in field && field.required;
/** `null` never passes for several: an empty list takes everything away (rule 73). */
const isNullable = (field: Settable): boolean => !(isRequired(field) || holdsSeveral(field));

function createOf(collection: Collection, nameOf: NameOf): CatalogAction {
  const inputOf = (field: Settable): CatalogField => {
    const given = "default" in field ? field.default : undefined;
    return {
      type: typeOf(field),
      settings: { ...settingsOf(field, nameOf), ...(given === undefined ? {} : { default: copyOf(given) }) },
      required: isRequired(field) && given === undefined,
      nullable: isNullable(field),
      notEmpty: isRequired(field) && isText(field),
    };
  };
  return {
    ...usual(collection, "create"),
    source: "collection",
    summary: `Create a record of ${collection.name}`,
    input: {
      ...chosenId(collection),
      ...Object.fromEntries(settable(collection).map((field) => [field.name, inputOf(field)])),
    },
    output: changed(collection),
    takesVersion: false,
    writes: [collection.name],
    creates: [collection.name],
  };
}

function updateOf(collection: Collection, nameOf: NameOf): CatalogAction {
  const fields = settable(collection);
  const written = namesIn(collection, fields);
  const inputOf = (field: Settable): CatalogField => ({
    type: typeOf(field),
    settings: settingsOf(field, nameOf),
    required: false,
    nullable: isNullable(field),
    notEmpty: isRequired(field) && isText(field),
  });
  return {
    ...usual(collection, "update"),
    source: "collection",
    summary: `Change a record of ${collection.name}`,
    input: { ...target(collection), ...Object.fromEntries(fields.map((field) => [field.name, inputOf(field)])) },
    output: changed(collection),
    target: "id",
    takesVersion: true,
    writes: written,
    changes: [...written],
  };
}

const deleteOf = (collection: Collection): CatalogAction => ({
  ...usual(collection, "delete"),
  source: "collection",
  summary: `Delete a record of ${collection.name}`,
  input: target(collection),
  output: { id: always("id", { collection: collection.name }) },
  target: "id",
  takesVersion: true,
  writes: [collection.name],
  deletes: [collection.name],
  risk: "risky",
});

/** Without a version: nobody can change a record while it is deleted. */
const restoreOf = (collection: Collection): CatalogAction => ({
  ...usual(collection, "restore"),
  source: "collection",
  summary: `Restore a deleted record of ${collection.name}`,
  input: target(collection),
  output: changed(collection),
  target: "id",
  takesVersion: false,
  writes: [collection.name],
  restores: [collection.name],
});

function transitionOf(
  collection: Collection,
  state: StateField,
  { action, event, require }: Transition,
  nameOf: NameOf,
): CatalogAction {
  const isNeeded = (field: Field) => require.some(({ owner, id }) => owner === field.owner && id === field.id);
  const fields = settable(collection).filter(isNeeded);
  const written = namesIn(collection, [state, ...fields]);
  // The record may have the value already. Emptying it here would leave the record without it.
  const inputOf = (field: Settable): CatalogField => ({
    type: typeOf(field),
    settings: settingsOf(field, nameOf),
    required: false,
    nullable: false,
    notEmpty: isText(field) || holdsSeveral(field),
  });
  return {
    ...usual(collection, action),
    source: "transition",
    summary: `Run ${action} on a record of ${collection.name}`,
    input: { ...target(collection), ...Object.fromEntries(fields.map((field) => [field.name, inputOf(field)])) },
    output: { ...changed(collection), [state.name]: always("state", stateSettings(collection, state)) },
    target: "id",
    takesVersion: true,
    writes: written,
    changes: [...written],
    emits: event === undefined ? [] : [`${collection.name}.${event}`],
  };
}

/** Which state field it is, and its states in the order of the model (rule 61). */
export const stateSettings = ({ name: collection }: Collection, { name, states }: StateField) => ({
  field: `${collection}.${name}`,
  states: states.map((state) => state.name),
});

const namesIn = (collection: Collection, fields: readonly Field[]) =>
  fields.map((field) => `${collection.name}.${field.name}`).sort();

/** A value that has to be there: the target of an action, or anything that it returns. */
const always = (type: CatalogField["type"], settings: CatalogField["settings"]): CatalogField => ({
  type,
  settings,
  required: true,
  nullable: false,
  notEmpty: false,
});
const target = ({ name }: Collection): Fields => ({ id: always("id", { collection: name, target: true }) });
/** The ID of a new record, if whoever makes it chooses it. No record has it yet, so `new` says that it names none. */
const chosenId = ({ name }: Collection): Fields => ({
  id: { ...always("id", { collection: name, new: true }), required: false },
});
const changed = ({ name }: Collection): Fields => ({
  id: always("id", { collection: name }),
  version: always("integer", {}),
});

const typeOf = (field: Settable) => (field.type === "relation" ? "id" : field.type);
const isText = ({ type }: Settable) => type === "string" || type === "text";

/** What limits the values. The model already holds what counts when a file says nothing. */
function settingsOf(field: Settable, nameOf: NameOf): Record<string, unknown> {
  switch (field.type) {
    case "string":
      return { max: field.max };
    case "integer":
      return {
        ...(field.min === undefined ? {} : { min: field.min }),
        ...(field.max === undefined ? {} : { max: field.max }),
      };
    case "decimal":
      return { precision: field.precision, scale: field.scale };
    case "enum":
      return { options: [...field.options] };
    case "relation":
      return { collection: nameOf(field.target), ...("many" in field ? { many: true } : {}) };
    case "file":
      return { kinds: [...field.kinds], maxSize: field.maxSize, many: field.many };
    default:
      return {};
  }
}

/** A default with parts has only texts and null inside. */
const copyOf = (value: unknown): unknown => (typeof value === "object" && value !== null ? { ...value } : value);
