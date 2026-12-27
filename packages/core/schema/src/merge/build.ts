// Makes the model from files in which every name points to something (RFC 13 rules 64 to 70 and 77).
import type { Json } from "@unpublished/contracts";
import type { Collection, Field, FieldRef, IndexPart, Model, Ref, Take } from "../model.ts";
import { hashOf, plainForm } from "../version.ts";
import {
  type AddedField,
  type CollectionFile,
  coreMember,
  type FieldContent,
  type RelationContent,
  type StateFieldContent,
  type TakeContent,
  type Targets,
} from "./collection-file.ts";
import { isSystemField } from "./references.ts";

// Those of a relation: see contentOf.
const withoutRequired: readonly Field["type"][] = ["number", "state", "relation"];
const withoutUnique: readonly Field["type"][] = [
  "text",
  "float",
  "boolean",
  "money",
  "zonedDatetime",
  "period",
  "state",
  "relation",
  "file",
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

const refsOfAdded = (added: readonly AddedField[]) =>
  added.map(({ name, owner, content }): [string, Ref] => [name, { owner, id: content.id }]);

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

/** A relation to several records is never `required` or `unique`. One to a single record has no `many` (rule 77). */
function contentOf(field: FieldContent): object {
  if (field.type !== "relation") {
    return field;
  }
  // The name on the way back stands where the way begins. A migration does not look there, so a new name needs none.
  const { many = false, required = false, unique = false, inverse: _, ...others } = field;
  return many ? { ...others, many } : { ...others, required, unique };
}

function fieldFrom(field: FieldContent, owner: string, fields: Map<string, Ref>, targets: Targets): Field {
  const { type } = field;
  return {
    owner,
    ...(withoutRequired.includes(type) ? {} : { required: false }),
    ...(withoutUnique.includes(type) ? {} : { unique: false }),
    ...(type === "string" ? { max: 512 } : {}),
    ...(type === "file" ? { many: false, maxSize: 100, sizes: [], public: false } : {}),
    // What the file says takes the place of a default. What neither has is absent (rule 65).
    ...contentOf(field),
    ...(field.type === "relation" ? relationSettings(field, targets) : {}),
    ...(field.type === "state" ? stateSettings(field, owner, fields) : {}),
  } as Field;
}

type Fields = ReadonlyMap<string, Ref>;

/** `fieldsAt` gives the fields of the collection to which the relation with this name points. */
function takeFrom(take: TakeContent, fields: Fields, fieldsAt: (relation: string) => Fields): Take {
  const { id, thing, after, of } = take;
  const own = (["during", "amount", "value"] as const).flatMap((key) => {
    const name = take[key];
    return name === undefined ? [] : [[key, named(fields, name)] as const];
  });
  return {
    ...{ id, thing: named(fields, thing) },
    ...Object.fromEntries(own),
    ...(after === undefined ? {} : { after }),
    ...(of === undefined ? {} : { of: named(fieldsAt(thing), of) }),
  };
}

interface Around {
  readonly targets: Targets;
  readonly byName: ReadonlyMap<string, CollectionFile>;
  readonly pointers: ReadonlyMap<string, readonly FieldRef[]>;
}

function collectionFrom(file: CollectionFile, { targets, byName, pointers }: Around): Collection {
  const { owner, content } = file;
  const { id, name, plural, scope, title, mode = "normal", extendable = mode === "normal", indexes = [] } = content;
  const fields = refsOf(owner, content.fields);
  const added = file.added ?? { fields: [], indexes: [] };
  const all = new Map([...fields, ...refsOfAdded(added.fields)]);
  const partOf = (part: string): IndexPart => (isSystemField(part) ? { system: part } : { field: named(all, part) });
  const fieldsAt = (relation: string) => {
    const field = content.fields.find((one) => one.name === relation);
    const thing = named(byName, field?.type === "relation" ? field.target : relation);
    return refsOf(thing.owner, thing.content.fields);
  };
  return {
    ...{ owner, id, name, plural, scope, mode, extendable },
    ...(title === undefined ? {} : { title: named(fields, title) }),
    fields: [
      ...content.fields.map((field) => fieldFrom(field, owner, fields, targets)),
      ...added.fields.map((one) => fieldFrom({ ...one.content, name: one.name }, one.owner, fields, targets)),
    ],
    indexes: [...indexes, ...added.indexes.map(({ names }) => names)].map((index) => index.map(partOf)),
    ...(content.takes === undefined ? {} : { takes: content.takes.map((take) => takeFrom(take, fields, fieldsAt)) }),
    pointedAtBy: pointers.get(name) ?? [],
  };
}

/** For each name of a collection, what points to it: in the order of `files`, then of their fields. */
function pointersIn(files: readonly CollectionFile[]): Map<string, FieldRef[]> {
  const pointers = files.flatMap(({ owner, content: { id, fields }, added }) =>
    [
      ...fields.map((field) => ({ owner, field })),
      ...(added?.fields ?? []).map((one) => ({ owner: one.owner, field: one.content })),
    ].flatMap((one) =>
      one.field.type === "relation"
        ? [
            {
              target: one.field.target,
              from: {
                ...{ collection: { owner, id }, field: { owner: one.owner, id: one.field.id } },
                ...(one.field.inverse !== undefined && { inverse: one.field.inverse }),
              },
            },
          ]
        : [],
    ),
  );
  const byTarget = Map.groupBy(pointers, ({ target }) => target);
  return new Map([...byTarget].map(([target, all]) => [target, all.map(({ from }) => from)]));
}

export function buildModel(files: readonly CollectionFile[], targets: Targets): Model {
  const sorted = files.toSorted((a, b) => (a.content.name < b.content.name ? -1 : 1));
  const pointers = pointersIn(sorted);
  const byName = new Map(files.map((file) => [file.content.name, file]));
  const model = {
    format: 1,
    collections: sorted.map((file) => collectionFrom(file, { targets, byName, pointers })),
    core: [{ ...coreMember, pointedAtBy: pointers.get(coreMember.name) ?? [] }],
  } as const;
  return { ...model, hash: hashOf(plainForm(model as unknown as Json)) };
}
