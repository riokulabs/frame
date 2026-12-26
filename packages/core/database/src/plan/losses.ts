// The answers of a person to a plan: a yes for each loss and each other package, and fill values (RFC 18 rules 23 to
// 26 and 30).
import { type Json, safeText } from "@unpublished/contracts";
import { type Collection, checkValue, type Field, listOf, type Ref, type ValueShape } from "@unpublished/schema";
import type { Change, ChangeRef } from "./compare.ts";
import { required } from "./cost.ts";
import { isGivenOut } from "./given-out.ts";
import { storedCollections } from "./hidden-fields.ts";
import type { Adopted, Migration, MigrationCode, MigrationProblem, Outcome } from "./migration.ts";

export interface Answers {
  readonly confirm?: readonly ChangeRef[];
  readonly adopt?: readonly { readonly key: string; readonly to: string }[];
  readonly fill?: readonly { readonly collection: Ref; readonly field: Ref; readonly value: Json }[];
}

const file = "migrations/next.json";
const problem = (code: MigrationCode, message: string, fix: string, place?: string): MigrationProblem => ({
  ...{ code, message, where: [{ file, ...(place === undefined ? {} : { place }) }], fix },
});

const isSame = (a: Ref | undefined, b: Ref | undefined) => a?.owner === b?.owner && a?.id === b?.id;
const isChange = (a: ChangeRef, b: ChangeRef) =>
  a.change === b.change && a.part === b.part && isSame(a.collection, b.collection) && isSame(a.field, b.field);

/** A yes holds for one package alone. */
const isFor = (answer: Pick<Adopted, "key" | "to">, { key, to }: Adopted) => answer.key === key && answer.to === to;

/** Puts the answers into the plan, or says which of them do not belong there. */
export function giveAnswers(
  migration: Migration,
  { confirm = [], adopt = [], fill = [] }: Answers,
): Outcome<{ readonly migration: Migration }> {
  const { changes, adopted } = migration;
  const problems = [
    ...confirm
      .filter((ref) => !changes.some((change) => isChange(change, ref)))
      .map((ref) => unknown(`This plan has no change "${nameOf(ref)}".`, changes)),
    ...adopt
      .filter(({ key, to }) => !adopted.some((one) => isFor({ key, to }, one)))
      .map(({ key, to }) =>
        unknown(`In this plan, ${safeText(key)} does not go to the package ${safeText(to)}.`, changes),
      ),
    ...fill.flatMap((one) => {
      const change = changes.find((change) => takesFill(change, one));
      return change === undefined ? [noFill(one)] : wrongFill(migration, change, one.value);
    }),
  ];
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const answered = {
    ...migration,
    changes: changes.map((change): Change => {
      const value = fill.find((one) => takesFill(change, one))?.value;
      return {
        ...change,
        ...(change.loss && confirm.some((ref) => isChange(change, ref)) ? { confirmed: true } : {}),
        ...(value === undefined ? {} : { ...required(true, true), fill: value }),
      };
    }),
    adopted: adopted.map((one) =>
      adopt.some((answer) => isFor(answer, one)) ? ({ ...one, confirmed: true } as const) : one,
    ),
  };
  return { ok: true, migration: answered };
}

/** What a plan still needs before it can be finished. */
export function findOpen(migration: Migration): MigrationProblem[] {
  const { changes, adopted } = migration;
  return [
    ...changes.filter(({ loss, confirmed }) => loss && confirmed !== true).map((change) => openLoss(migration, change)),
    ...adopted
      .filter(({ confirmed }) => confirmed !== true)
      .map(({ key, from, to }) => {
        const [plugin, before, now] = [key, from, to].map(safeText);
        const message = `The plugin ${plugin} comes from ${now} now. It gets everything that ${before} stored.`;
        const fix = `Say yes if ${now} may have these records. Otherwise take it out.`;
        return problem("migration.confirm_package", message, fix, `adopted: ${plugin}`);
      }),
    ...changes.flatMap((change) => (change.fill === undefined ? [] : wrongFill(migration, change, change.fill))),
  ];
}

/** Such as `remove app col_ticket fld_resolution`. */
export const nameOf = ({ change, collection, field, part }: ChangeRef): string =>
  [
    change,
    collection.owner,
    collection.id,
    ...(field === undefined ? [] : [field.id]),
    ...(part === undefined ? [] : [part]),
  ]
    .map(safeText)
    .join(" ");

function unknown(message: string, changes: readonly Change[]): MigrationProblem {
  const losses = changes.filter(({ loss }) => loss).map(nameOf);
  const fix =
    losses.length === 0
      ? "Take this yes back: no change of this plan needs one."
      : `Say yes to one of these: ${losses.join(", ")}.`;
  return problem("migration.unknown_change", message, fix);
}

/** What was removed has its name in `from`. */
function partsOf(migration: Migration, { collection, field, change, from }: Change) {
  const removed = change === "remove" ? (from as { readonly name?: string } | undefined) : undefined;
  const holder = storedCollections(migration).find((one) => isSame(one, collection));
  const setting = holder?.fields.find((one) => isSame(one, field));
  return {
    holder,
    setting,
    collectionName: safeText(holder?.name ?? removed?.name ?? collection.id),
    fieldName: safeText(setting?.name ?? removed?.name ?? field?.id ?? ""),
  };
}

function openLoss(migration: Migration, change: Change): MigrationProblem {
  const { collectionName, fieldName } = partsOf(migration, change);
  const owner = `(owner ${safeText(change.collection.owner)})`;
  const fix = "Say yes to this change, or take it back.";
  const lost = (message: string, place: string) => problem("migration.confirm_loss", message, fix, place);
  if (change.field === undefined) {
    const { hiddenFields = [] } = change.from as { readonly hiddenFields?: readonly { readonly name: string }[] };
    const names = listOf(hiddenFields.map(({ name }) => name));
    const also = hiddenFields.length === 0 ? "" : ` What disabled plugins left in it goes too: ${names}.`;
    const message = `This removes the collection ${collectionName} ${owner}, with all its fields and records.${also}`;
    return lost(message, collectionName);
  }
  const of = `${fieldName} of ${collectionName} ${owner}`;
  const place = `${collectionName}: fields: ${fieldName}`;
  if (change.change === "remove") {
    return lost(`This removes the field ${of}, with everything in it.`, place);
  }
  return change.part === "onDelete"
    ? lost(`With the relation ${of} on cascade, records can be deleted along with others.`, `${place}: onDelete`)
    : lost(
        `The field ${of} no longer counts as personal. When the data of a person has to be erased, it is not found.`,
        `${place}: ${safeText(change.part ?? change.change)}`,
      );
}

type Fill = NonNullable<Answers["fill"]>[number];

/** A new state field has its value already (rule 20). */
const takesFill = (change: Change, { collection, field }: Fill) =>
  isChange(change, { collection, field, change: "require" }) && change.to === true && !isFirstState(change);
const isFirstState = ({ change, from }: Change) => change === "require" && from === undefined;

const noFill = ({ collection, field }: Fill) =>
  problem(
    "migration.invalid_fill",
    `The field ${safeText(field.id)} of ${safeText(collection.id)} takes no fill value. ` +
      "Only a field that becomes required takes one, and a state gets its first state by itself.",
    "Take this value back.",
  );

function wrongFill(migration: Migration, change: Change, value: Json): MigrationProblem[] {
  const { holder, setting, collectionName, fieldName } = partsOf(migration, change);
  const why = holder === undefined || setting === undefined ? "It is not there." : whyNot(holder, setting, value);
  if (why === undefined) {
    return [];
  }
  const message = `The field ${fieldName} of ${collectionName} cannot get this fill value. ${why}`;
  const place = `${collectionName}: fields: ${fieldName}: fill`;
  return [problem("migration.invalid_fill", message, "Give a value that the field allows, or none.", place)];
}

/** S-023, "Limits". */
function whyNot(collection: Collection, field: Field, value: Json): string | undefined {
  switch (field.type) {
    case "state":
      return value === field.initial.id ? undefined : "A state gets its first state.";
    case "relation":
      return "No record belongs to every workspace.";
    case "file":
    case "number":
      return "Each record needs a value of its own.";
  }
  if (isGivenOut(collection, field)) {
    return "It is given out only once, and all records without one would get the same.";
  }
  if (collection.mode === "append-only") {
    return "The records of this collection are never edited.";
  }
  if ("unique" in field && field.unique) {
    return "Each record needs a value of its own.";
  }
  if (value === "") {
    return "A required text cannot be empty.";
  }
  const checked = checkValue(field as ValueShape, value);
  return checked.ok ? undefined : `It has to be ${checked.faults.join(", and ")}.`;
}
