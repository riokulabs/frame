// How an author defines an action (RFC 14 rules 1 to 8). Nothing here checks anything or throws: `makeCatalog` reports
// every mistake of all definitions at once.

import type { Kinds, Level } from "./action.ts";
import type { ActionContext } from "./action-context.ts";
import type { Decimal, Money, NoRounds, Rounds } from "./amounts/amounts.ts";
import { noteDefinition } from "./noted.ts";

/** `Filled`: the value is always there, because the field is required or has a default. */
export interface Shape<K extends keyof Kinds = keyof Kinds, Filled extends boolean = boolean> {
  readonly type: K;
  readonly settings: Readonly<Record<string, unknown>>;
  /** Only for the compiler. */
  readonly filled?: Filled;
}
export type Shapes = Readonly<Record<string, Shape>>;
export type Values<S extends Shapes> = {
  [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? N : never]: Kinds[S[N]["type"]];
} & { [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? never : N]?: Kinds[S[N]["type"]] };

/** What code can give for a field: also an amount that it has calculated. */
interface Calculated {
  readonly decimal: Decimal;
  readonly money: Money;
}
type Given<K extends keyof Kinds> = Kinds[K] | (K extends keyof Calculated ? Calculated[K] : never);
/** What code gives for these fields: an output, or the input of a job. */
export type Returned<S extends Shapes> = {
  [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? N : never]: Given<S[N]["type"]>;
} & { [N in keyof S as S[N] extends Shape<keyof Kinds, true> ? never : N]?: Given<S[N]["type"]> };

/** The rights of a role say nothing about the person, so code with a role has no `can`. */
export type WithoutCanFor<As, Given> = [As] extends [string] ? Omit<Given, "can"> : Given;

export interface ActionCode<
  I extends Shapes,
  O extends Shapes,
  R extends Rounds = Rounds,
  As extends string | undefined = string | undefined,
> {
  readonly summary: string;
  readonly input: I;
  readonly output: O;
  readonly writes?: readonly string[];
  readonly calls?: readonly string[];
  readonly emits?: readonly string[];
  /** Each way in which the code rounds with `ctx.round` and `ctx.divide`, by a name such as "price". */
  readonly rounds?: R;
  readonly runsAs?: As;
  readonly risk: Level | ((of: { readonly input: Values<I> }) => Level);
  run(ctx: WithoutCanFor<As, ActionContext<keyof R & string>>, input: Values<I>): Promise<Returned<O>>;
}

/** What `defineAction` returns. `never` lets a list hold different actions. */
export interface ActionDefinition extends Omit<ActionCode<Shapes, Shapes>, "risk" | "run"> {
  readonly kind: "action";
  readonly name: string;
  readonly risk: Level | ((of: never) => Level);
  run(ctx: ActionContext, input: never): Promise<unknown>;
}

export function defineAction<
  const I extends Shapes,
  const O extends Shapes,
  const R extends Rounds = NoRounds,
  const As extends string | undefined = undefined,
>(name: string, code: ActionCode<I, O, R, As>): ActionDefinition {
  return noteDefinition("action", name, copyWith(code, { kind: "action", name }) as unknown as ActionDefinition);
}

/** Copies the entries of `given` without running a getter, which whoever checks it then refuses. `own` wins. */
export function copyWith(given: unknown, own: object): Record<string, unknown> {
  const entries = typeof given === "object" && given !== null ? Object.getOwnPropertyDescriptors(given) : {};
  return Object.defineProperties({}, { ...entries, ...Object.getOwnPropertyDescriptors(own) });
}

interface Needed {
  readonly required?: boolean;
}
interface With<Value> extends Needed {
  readonly default?: Value;
}
/** Whether the value is always there with these settings. */
type FilledBy<S> = S extends { readonly required: true } | { readonly default: string | number | boolean | object }
  ? true
  : false;

/** The helper for a type whose settings all may be left out. */
const helper =
  <K extends keyof Kinds, Settings extends object = With<Kinds[K]>>(type: K) =>
  <const S extends Settings = Settings>(settings?: S): Shape<K, FilledBy<S>> => ({
    type,
    settings: (settings ?? {}) as Shape["settings"],
  });

export const string = helper<"string", With<string> & { readonly max?: number }>("string");
export const text = helper("text");
export const integer = helper<"integer", With<number> & { readonly min?: number; readonly max?: number }>("integer");
export const float = helper("float");
export const bigint = helper("bigint");
export const boolean = helper("boolean");
export const date = helper("date");
export const time = helper("time");
export const datetime = helper("datetime");
export const money = helper("money");
export const zonedDatetime = helper("zonedDatetime");
export const period = helper("period");
/** Only for an output. */
export const number = helper<"number", Needed>("number");

export const flag = (): Shape<"boolean", true> => boolean({ default: false });

export const decimal = <const S extends With<string> & { readonly precision: number; readonly scale: number }>(
  settings: S,
): Shape<"decimal", FilledBy<S>> => ({ type: "decimal", settings: settings as Shape["settings"] });

export const choice = <const S extends With<string> & { readonly options: readonly string[] }>(
  settings: S,
): Shape<"enum", FilledBy<S>> => ({ type: "enum", settings: settings as Shape["settings"] });

interface LookedUp {
  /** Only with `runsAs`: the role has to be allowed to read the record, and not whoever asks. */
  readonly asRole?: true;
}

/** The ID of a record of this collection. */
export const id = <const S extends Needed & LookedUp = Record<never, never>>(
  collection: string,
  settings?: S,
): Shape<"id", FilledBy<S>> => ({ type: "id", settings: copyWith(settings, { collection }) });

/** The ID of the record that the action is about. It is always required. */
export const target = (collection: string, settings?: LookedUp): Shape<"id", true> => ({
  type: "id",
  settings: copyWith(settings, { collection, target: true }),
});

/** Only for an output. `field` is a collection, a dot and a state field, such as "ticket.status". */
export const state = <const S extends Needed = Record<never, never>>(
  field: string,
  settings?: S,
): Shape<"state", FilledBy<S>> => ({ type: "state", settings: copyWith(settings, { field }) });
