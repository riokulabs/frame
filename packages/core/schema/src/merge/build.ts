// Makes the model from files in which every name points to something (RFC 13 rules 64 to 70 and 77).
import type { Json } from "@unpublished/contracts";
import type { Collection, Field, FieldRef, IndexPart, Model, Ref } from "../model.ts";
import { hashOf, plainForm } from "../version.ts";
import {
  type CollectionFile,
  type FieldContent,
  member,
  type RelationContent,
  type StateFieldContent,
  type Targets,
} from "./collection-file.ts";
import { isSystemField } from "./references.ts";

const withoutRequired: readonly Field["type"][] = ["number", "state"];
const withoutUnique: readonly Field["type"][] = [
  "text",
  "float",
  "boolean",
  "money",
  "zonedDatetime",
  "period",
  "state",
];

/** What has this name. That there is something was checked before. */
function named<T>(all: ReadonlyMap<string, T>, name: string): T {
  const found = all.get(name);
  if (found === undefined) {
    throw new Error(`Nothing is called ${JSON.stringify(name)}, although the references were checked.`);
  }
  return found;
}

/** The names of one file, each with what it points to. */
const refsOf = (owner: string, parts: readonly { readonly id: string; readonly name: string }[]) =>
  new Map(parts.map(({ id, name }): [string, Ref] => [name, { owner, id }]));

function relationSettings({ target: name, onDelete = "restrict" }: RelationContent, targets: Targets) {
  const { ref, scope } = named(targets, name);
  return scope === "global" ? { target: ref, global: true } : { target: ref, global: false, onDelete };
}

function stateSettings({ initial, states, transitions }: StateFieldContent, owner: string, fields: Map<string, Ref>) {
  const refs = refsOf(owner, states);
  return {
    initial: named(refs, initial),
    states: states.map((state) => ({ effects: [], ...state })),
    transitions: transitions.map(({ from, to, require = [], ...rest }) => ({
      ...rest,
      from: from.map((name) => named(refs, name)),
      to: named(refs, to),
      require: require.map((name) => named(fields, name)),
    })),
  };
}

/** False says the same as nothing (rule 77), and no file that says true gets here (rule 89). */
function withoutMany(field: FieldContent): FieldContent {
  const { many: _, ...others } = field as FieldContent & { readonly many?: boolean };
  return others;
}

function fieldFrom(field: FieldContent, owner: string, fields: Map<string, Ref>, targets: Targets): Field {
  const { type } = field;
  return {
    owner,
    ...(withoutRequired.includes(type) ? {} : { required: false }),
    ...(withoutUnique.includes(type) ? {} : { unique: false }),
    ...(type === "string" ? { max: 512 } : {}),
    // What the file says takes the place of a default. What neither has is absent (rule 65).
    ...withoutMany(field),
    ...(field.type === "relation" ? relationSettings(field, targets) : {}),
    ...(field.type === "state" ? stateSettings(field, owner, fields) : {}),
  } as Field;
}

function collectionFrom(file: CollectionFile, targets: Targets, pointedAtBy: readonly FieldRef[]): Collection {
  const { owner, content } = file;
  const { id, name, plural, scope, title, mode = "normal", extendable = mode === "normal", indexes = [] } = content;
  const fields = refsOf(owner, content.fields);
  const partOf = (part: string): IndexPart => (isSystemField(part) ? { system: part } : { field: named(fields, part) });
  return {
    ...{ owner, id, name, plural, scope, mode, extendable },
    ...(title === undefined ? {} : { title: named(fields, title) }),
    fields: content.fields.map((field) => fieldFrom(field, owner, fields, targets)),
    indexes: indexes.map((index) => index.map(partOf)),
    pointedAtBy,
  };
}

/** For each name of a collection, what points to it: in the order of `files`, then of their fields. */
function pointersIn(files: readonly CollectionFile[]): Map<string, FieldRef[]> {
  const pointers = files.flatMap(({ owner, content: { id, fields } }) =>
    fields
      .filter((field) => field.type === "relation")
      .map((field) => ({
        target: field.target,
        from: { collection: { owner, id }, field: { owner, id: field.id } },
      })),
  );
  const byTarget = Map.groupBy(pointers, ({ target }) => target);
  return new Map([...byTarget].map(([target, all]) => [target, all.map(({ from }) => from)]));
}

export function buildModel(files: readonly CollectionFile[], targets: Targets): Model {
  const sorted = files.toSorted((a, b) => (a.content.name < b.content.name ? -1 : 1));
  const pointers = pointersIn(sorted);
  const model = {
    format: 1,
    collections: sorted.map((file) => collectionFrom(file, targets, pointers.get(file.content.name) ?? [])),
    core: [{ ...member, pointedAtBy: pointers.get(member.name) ?? [] }],
  } as const;
  return { ...model, hash: hashOf(plainForm(model as unknown as Json)) };
}
