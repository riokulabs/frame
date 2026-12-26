// What an action states about itself, and what the catalog of actions gives (RFC 14).
import type { Rounds } from "./amounts/amounts.ts";

export type Level = "low" | "risky" | "forbidden";

/** The types of the fields in a catalog, each with the values that it holds. */
export interface Kinds {
  readonly string: string;
  readonly text: string;
  readonly integer: number;
  readonly float: number;
  readonly bigint: string;
  readonly decimal: string;
  readonly boolean: boolean;
  readonly enum: string;
  readonly date: string;
  readonly time: string;
  readonly datetime: string;
  readonly id: string;
  readonly number: number;
  readonly state: string;
  readonly money: { readonly amount: string; readonly currency: string };
  readonly zonedDatetime: { readonly local: string; readonly zone: string };
  readonly period: { readonly start: string; readonly end: string | null };
}

export interface CatalogField {
  /** A file is given by its ID. */
  readonly type: keyof Kinds | "file";
  /** Only those of rule 61. */
  readonly settings: Readonly<Record<string, unknown>>;
  /** The caller has to give the value, or an output always has it (rule 59). */
  readonly required: boolean;
  /** `null` passes (rule 41). */
  readonly nullable: boolean;
  /** An empty text is refused (rule 42). */
  readonly notEmpty: boolean;
}

export interface CatalogAction {
  readonly name: string;
  readonly owner: string;
  readonly source: "collection" | "transition" | "code";
  readonly version: 1;
  readonly summary: string;
  readonly input: Readonly<Record<string, CatalogField>>;
  readonly output: Readonly<Record<string, CatalogField>>;
  /** The name of the input field that holds the ID of the record, such as "id". */
  readonly target?: string;
  readonly takesVersion: boolean;
  readonly systemWorkspaceOnly: boolean;
  readonly runsAs?: string;
  /**
   * A role whose rights count beside those of whoever asked: that of a plugin, for the action of a route that it brings. It
   * comes from who brought it, and nothing that the plugin writes can set it.
   */
  readonly heldTo?: string;
  readonly writes: readonly string[];
  readonly creates: readonly string[];
  readonly changes: readonly string[];
  readonly deletes: readonly string[];
  /** The collections of which it brings back deleted records (rule 67). */
  readonly restores: readonly string[];
  readonly calls: readonly string[];
  readonly emits: readonly string[];
  /** The jobs that it may enqueue with `ctx.later`. Absent if there are none. */
  readonly later?: readonly string[];
  /** How its code rounds, by name and sorted. */
  readonly rounds: Rounds;
  /** The action's own name, then those that it calls (rule 33). Empty if there is no right for it (RFC 39 rule 29). */
  readonly permissions: readonly string[];
  readonly risk: Level | "by input";
}

export type ActionCodeName =
  | "action.invalid_definition"
  | "action.wrong_owner"
  | "action.unknown_collection"
  | "action.duplicate_name"
  | "action.reserved_name"
  | "action.unknown_write"
  | "action.forbidden_write"
  | "action.unknown_call"
  | "action.write_not_allowed"
  | "action.forbidden_call"
  | "action.invalid_event"
  | "job.unknown";

export interface ActionProblem {
  readonly code: ActionCodeName;
  /** The name as the definition has it, or nothing if it has none that can be used (rule 65). */
  readonly actions: readonly string[];
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

export interface Fault {
  readonly field?: string;
  readonly message: string;
}

export type Refusal =
  | { readonly ok: false; readonly code: "input.invalid"; readonly faults: readonly Fault[]; readonly more: boolean }
  | { readonly ok: false; readonly code: "action.unknown" };

export type Checked = {
  readonly ok: true;
  readonly values: Readonly<Record<string, unknown>>;
  /** What the caller had seen of the record. It is no value to write. */
  readonly seen?: { readonly version: number } | { readonly expectedEditVersion: number };
};

export interface Actions {
  readonly catalog: readonly CatalogAction[];
  checkInput(name: string, input: unknown): Checked | Refusal;
  /** `failed` is for the log and never reaches the caller (rule 50). */
  riskOf(
    name: string,
    input: unknown,
  ): { readonly ok: true; readonly level: Level; readonly failed: boolean } | Refusal;
}
