// How a later version brings the framework's own tables to their next form (RFC 75 rules 1 to 6 and 20 to 22). Plain data: a step
// holds all that it needs, and takes nothing from the tables of today, because the next form can change those again.
import type { Engine } from "../connect/connect.ts";
import { ownForm } from "./form.ts";
import type { Right } from "./rights.ts";

/** SQL that we wrote, for each database. */
export type ForEach = Readonly<Record<Engine, string>>;

interface OnTable {
  readonly table: string;
  /** The table also stands in the database with the list of companies. */
  readonly isOfList?: true;
}
export type FormStep = OnTable &
  (
    | {
        readonly kind: "table";
        readonly as: ForEach;
        /** What the account of the app may do there. The version that runs this may not know the table any more. */
        readonly rights: readonly Right[];
      }
    | {
        readonly kind: "column";
        readonly name: string;
        readonly type: ForEach;
        /** A fixed value. Without it, the column may be empty: an older version goes on writing rows that do not have it. */
        readonly standard?: ForEach;
      }
    | { readonly kind: "index"; readonly name: string; readonly on: readonly string[] }
    /** `value` is worked out from the same row, and `by` is the primary key, along which the rows are gone through. */
    | { readonly kind: "fill"; readonly column: string; readonly value: ForEach; readonly by: readonly string[] }
    | { readonly kind: "required"; readonly column: string }
    | { readonly kind: "remove"; readonly column?: string; readonly index?: string }
  );

export interface Form {
  readonly form: number;
  /** The first version that has it, such as "2.0.0". */
  readonly version: string;
  readonly expand: readonly FormStep[];
  readonly contract: readonly FormStep[];
}

export interface KnownForms {
  /** That of the tables which this version makes in an empty database. */
  readonly own: number;
  /** From 2 on, in their order. Once released, the steps of one never change. */
  readonly forms: readonly Form[];
  /** The oldest form that this version can bring along, and the last version that has it. */
  readonly reaches: { readonly form: number; readonly version: string };
}

/** Until the first release there is only the first form. */
export const ourForms: KnownForms = { own: ownForm, forms: [], reaches: { form: 1, version: "1" } };

/**
 * These get rows with the records, requests and jobs of an app, besides those that are split by month. A step on one of them would hold
 * a large app up, unless it is over at once.
 */
const growing: ReadonlySet<string> = new Set([
  ...["sys_commit", "sys_change", "sys_change_values", "sys_change_large"],
  ...["sys_record", "sys_taken", "sys_made", "sys_job", "sys_request_key", "sys_trash", "sys_trash_link"],
]);

/** What must never stand in a form. For the test of every version that brings one. */
export function faultsIn({ own, forms }: KnownForms): readonly string[] {
  const numbers = forms.map(({ form }) => form);
  const inOrder = Array.from({ length: own - 1 }, (_, index) => index + 2);
  return [
    ...(numbers.join() === inOrder.join()
      ? []
      : [`The forms are ${numbers.join(", ")}, and not all from 2 to ${own}.`]),
    ...forms.flatMap(({ form, expand, contract }) => [
      ...expand
        .filter(({ kind }) => kind === "required" || kind === "remove")
        .map((step) => `Form ${form}: ${nameOf(step)} would break the version before. It belongs to contracting.`),
      ...[...expand, ...contract].flatMap((step) =>
        faultsOfColumn(step).map((fault) => `Form ${form}: ${nameOf(step)} ${fault}`),
      ),
      ...[...expand, ...contract]
        .filter((step) => growing.has(step.table) && costOf(step) === "every-record")
        .map((step) => `Form ${form}: ${nameOf(step)} reads or writes every row, and ${step.table} can grow.`),
    ]),
  ];
}

/** A text, a number, true or false. Anything else can be worked out for each row, and the server would write the whole table anew. */
const fixed = /^(?:'(?:[^'\\]|'')*'|-?\d+(?:\.\d+)?|true|false)$/iu;

function faultsOfColumn(step: FormStep): readonly string[] {
  if (step.kind !== "column") {
    return [];
  }
  const { type, standard } = step;
  const isRequired = /\bnot\s+null\b/iu.test(`${type.postgres} ${type.mariadb}`);
  const isFixed = standard === undefined || Object.values(standard).every((one) => fixed.test(one));
  return [
    ...(isRequired && standard === undefined
      ? ["is required and has no standard, so the version before could not write a row any more."]
      : []),
    ...(isFixed ? [] : ["has a standard that is not a fixed value, so every row would be written anew."]),
  ];
}

/** As in the plan of a migration (RFC 18 rule 13). */
export function costOf(step: FormStep): "instant" | "every-record" | "removes" {
  if (step.kind === "index" || step.kind === "fill" || step.kind === "required") {
    return "every-record";
  }
  return step.kind === "remove" && step.index === undefined ? "removes" : "instant";
}

/** The journal keeps it, so it stays the same in every version. */
export function nameOf(step: FormStep): string {
  switch (step.kind) {
    case "table":
      return `create-table ${step.table}`;
    case "column":
      return `add-column ${step.table}.${step.name}`;
    case "index":
      return `add-index ${step.name}`;
    case "fill":
      return `fill ${step.table}.${step.column}`;
    case "required":
      return `require ${step.table}.${step.column}`;
    default:
      return `remove ${[step.table, step.column ?? step.index].filter((part) => part !== undefined).join(".")}`;
  }
}

/** One change of the framework's own tables, for whoever plans a migration or has run one. */
export type FormChange = {
  /** Nobody finds it in a file of the app. */
  readonly owner: "core";
  readonly form: number;
  readonly version: string;
  /** Such as `add-column sys_job.reason`. */
  readonly change: string;
  readonly cost: ReturnType<typeof costOf>;
  readonly part: "expand" | "contract";
};

/** What each of these forms does. After its contracting, no older version can use the database, and nothing leads back. */
export const changesOfForms = (forms: readonly Form[] = ourForms.forms): readonly FormChange[] =>
  forms.flatMap(({ form, version, ...parts }) =>
    (["expand", "contract"] as const).flatMap((part) =>
      parts[part].map((step): FormChange => {
        return { owner: "core", form, version, change: nameOf(step), cost: costOf(step), part };
      }),
    ),
  );
