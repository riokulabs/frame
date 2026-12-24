// Checks that what a record takes is something that can be given out (RFC 40 rules 2 to 6).
import { listOf, shownValue } from "../shown.ts";
import {
  type CollectionFile,
  coreMember,
  type FieldContent,
  type RelationContent,
  type TakeContent,
  type Target,
  type Targets,
} from "./collection-file.ts";
import type { Found } from "./found.ts";

type Refuse = (key: keyof TakeContent, message: string, fix: string) => void;

export function checkTaken(files: readonly CollectionFile[], targets: Targets): Found[] {
  const byName = new Map(files.map((file) => [file.content.name, file]));
  return files.flatMap((file) =>
    (file.content.takes ?? []).flatMap((take, index) => {
      const found: Found[] = [];
      const refuse: Refuse = (key, message, fix) =>
        found.push({ code: "schema.invalid_value", where: [{ file, place: ["takes", index, key] }], message, fix });
      checkOwnFields(file, take, refuse);
      const thing = thingOf(file, take, targets, refuse);
      const holder = thing === undefined ? undefined : byName.get(thing);
      if (take.of !== undefined && holder !== undefined) {
        checkField(holder, take, "of", refuse);
      }
      return found;
    }),
  );
}

/** What the field of each key has to be. */
const wanted = {
  during: {
    what: 'a required field of the type "period"',
    fits: (field) => field.type === "period" && isRequired(field),
  },
  of: {
    what: 'a required field of the type "integer"',
    fits: (field) => field.type === "integer" && isRequired(field),
  },
  amount: {
    what: 'a required field of the type "integer" with a "min" of 1 or more',
    fits: (field) => field.type === "integer" && isRequired(field) && (field.min ?? 0) >= 1,
  },
  value: { what: 'a field of the type "string" or "enum"', fits: ({ type }) => type === "string" || type === "enum" },
} satisfies Partial<Record<keyof TakeContent, { what: string; fits: (field: FieldContent) => boolean }>>;
const isRequired = (field: FieldContent) => "required" in field && field.required === true;

function checkOwnFields(file: CollectionFile, take: TakeContent, refuse: Refuse): void {
  for (const key of ["during", "amount", "value"] as const) {
    if (take[key] !== undefined) {
      checkField(file, take, key, refuse);
    }
  }
}

/** `holder` is the file whose field is named. */
function checkField(
  { content: { name: collection, fields } }: CollectionFile,
  take: TakeContent,
  key: keyof typeof wanted,
  refuse: Refuse,
): void {
  const { what, fits } = wanted[key];
  const field = fields.find(({ name }) => name === take[key]);
  if (field === undefined || !fits(field)) {
    const problem = field === undefined ? `is no field of ${shownValue(collection)}` : "cannot stand here";
    const fitting = fields.filter(fits).map(({ name }) => name);
    const fix = fitting.length === 0 ? "name such a field, or add one." : `write one of these: ${listOf(fitting)}.`;
    refuse(key, `${shownValue(take[key])} ${problem}. It has to be ${what} there.`, fix);
  }
}

/** The name of the collection of the thing, if something of it can be given out here. */
function thingOf(
  { owner, content: { fields } }: CollectionFile,
  { thing: name }: TakeContent,
  targets: Targets,
  refuse: Refuse,
): string | undefined {
  const field = fields.find((one) => one.name === name);
  if (field?.type !== "relation" || field.many === true) {
    const problem = field === undefined ? "is no field of this collection" : "cannot be the thing";
    const fix = "name a relation, or add one.";
    refuse("thing", `${shownValue(name)} ${problem}. The thing is a relation to one record.`, fix);
    return undefined;
  }
  const target = targets.get(field.target);
  if (target === undefined) {
    return undefined; // It is reported at the relation.
  }
  const reason = whyNot(owner, field, target);
  if (reason !== undefined) {
    refuse("thing", `${shownValue(name)} cannot be the thing: ${reason.why}`, reason.fix);
    return undefined;
  }
  return field.target;
}

function whyNot(
  owner: string,
  { target: name }: RelationContent,
  target: Target,
): { why: string; fix: string } | undefined {
  if (target.ref.owner === coreMember.owner) {
    return { why: "a member cannot be given out yet.", fix: "name another relation." };
  }
  // "Taken" would tell one workspace of another.
  if (target.scope === "global") {
    const why = `${shownValue(name)} is global, and only what belongs to one workspace can be given out.`;
    return { why, fix: "name a relation to a collection of the workspace." };
  }
  // A plugin could take what others have to give out.
  if (owner !== "app" && target.ref.owner !== owner) {
    const why = `${shownValue(name)} is not of this plugin, and a plugin gives out only what is its own.`;
    return { why, fix: "name a relation to a collection of the same plugin." };
  }
  return undefined;
}
