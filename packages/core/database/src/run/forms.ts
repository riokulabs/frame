// How a later version brings the framework's own tables to their next form (RFC 75 rules 1 to 6 and 20 to 22). Plain data: a step
// holds all that it needs, and takes nothing from the tables of today, because the next form can change those again.
import type { Engine } from "../connect/connect.ts";
import { controlTables } from "./control.ts";
import { ownForm } from "./form.ts";
import type { Right } from "./rights.ts";

/** SQL that we wrote, for each database. */
export type ForEach = Readonly<Record<Engine, string>>;

interface OnTable {
  readonly table: string;
  /** The table also stands in the database with the list of companies. */
  readonly isOfList?: true;
}
/**
 * Once the new column counts alone, nobody writes the old one any more. If it is required, a row could not be added then, so before that
 * it may be empty, or it gets a fixed value that nobody reads.
 */
interface OldColumn {
  readonly name: string;
  /** That of the column without `NOT NULL`. MariaDB writes the whole table anew for it, so not on a table that can grow. */
  readonly type?: ForEach;
  /** The fixed value, which is there at once, also on a large table. */
  readonly standard?: ForEach;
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
    | {
        readonly kind: "fill";
        readonly column: string;
        /** Worked out from the same row. */
        readonly value: ForEach;
        /** The primary key, along which the rows are gone through. */
        readonly by: readonly string[];
        /**
         * What `value` reads stays as it is once the row is made. Only then may it stand in expanding: an older version goes on changing
         * the old columns, and what was filled before that would be wrong. Any other value is filled while contracting, and until then
         * every version writes and reads the old columns.
         */
        readonly neverChanges?: true;
      }
    /** `type` as in `column`, with its fixed value if it has one: MariaDB takes the whole column anew. */
    | { readonly kind: "required"; readonly column: string; readonly type: ForEach }
    | {
        readonly kind: "remove";
        readonly index?: string;
        /**
         * What of the app or its people goes for good, such as "the notes about members". Somebody has to agree to it. Never left out,
         * because nobody would be asked then.
         */
        readonly loses: "nothing" | { readonly what: string };
        readonly column?: OldColumn;
      }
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

const ofList: ReadonlySet<string> = new Set(controlTables("postgres").map(({ name }) => name));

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
      ...expand
        .filter((step) => step.kind === "fill" && step.neverChanges !== true)
        .map(
          (step) =>
            `Form ${form}: ${nameOf(step)} can be out of date once the version before writes. It belongs to contracting.`,
        ),
      ...contract
        .filter((step) => step.kind === "remove" && step.table === "sys_member" && step.index === undefined)
        .map(
          (step) =>
            `Form ${form}: ${nameOf(step)} takes values of members away, which the history and the trash still have. ` +
            "This version cannot do that yet.",
        ),
      ...[...expand, ...contract]
        .filter(({ table, isOfList }) => ofList.has(table) && isOfList !== true)
        .map(
          (step) =>
            `Form ${form}: ${nameOf(step)} leaves out the database with the list of companies, which has this table too.`,
        ),
      ...[...expand, ...contract].flatMap((step) =>
        faultsOfColumn(step).map((fault) => `Form ${form}: ${nameOf(step)} ${fault}`),
      ),
      ...[...expand, ...contract]
        .filter((step) => growing.has(step.table) && readsEveryRow(step))
        .map((step) => `Form ${form}: ${nameOf(step)} reads or writes every row, and ${step.table} can grow.`),
    ]),
  ];
}

/** A text, a number, true or false. Anything else can be worked out for each row, and the server would write the whole table anew. */
const fixed = /^(?:'(?:[^'\\]|'')*'|-?\d+(?:\.\d+)?|true|false)$/iu;

const isFixed = (standard: ForEach) => Object.values(standard).every((one) => fixed.test(one));
const notFixed = "has a standard that is not a fixed value, so every row would be written anew.";

function faultsOfColumn(step: FormStep): readonly string[] {
  if (step.kind === "remove" && step.column?.standard !== undefined) {
    return isFixed(step.column.standard) ? [] : [notFixed];
  }
  if (step.kind !== "column") {
    return [];
  }
  const { type, standard } = step;
  const isRequired = /\bnot\s+null\b/iu.test(`${type.postgres} ${type.mariadb}`);
  return [
    ...(isRequired && standard === undefined
      ? ["is required and has no standard, so the version before could not write a row any more."]
      : []),
    ...(standard === undefined || isFixed(standard) ? [] : [notFixed]),
  ];
}

const readsEveryRow = (step: FormStep): boolean =>
  costOf(step) === "every-record" || (step.kind === "remove" && step.column?.type !== undefined);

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
      return `remove ${[step.table, step.column?.name ?? step.index].filter((part) => part !== undefined).join(".")}`;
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
