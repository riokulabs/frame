// How an author defines a hook (RFC 23 rules 16 to 24 and 52). Nothing here checks anything or throws: a mistake is
// reported at the start, with all the others.
import type { ActionContext } from "../action-context.ts";
import type { NoRounds, Rounds } from "../amounts/amounts.ts";
import type { ReadData } from "../data-access.ts";
import { noteDefinition } from "../noted.ts";

/** What a before hook gets. It only reads. */
export type BeforeContext<Names extends string = never> = Pick<
  ActionContext<Names>,
  "now" | "settings" | "use" | "can" | "log" | "measure" | "round" | "divide"
> & { readonly data: ReadData };

/** A hook says no with `refuse`, which it imports like an action. */
export interface BeforeCall {
  readonly input: Readonly<Record<string, unknown>>;
}
export interface InsideCall extends BeforeCall {
  readonly target?: { readonly id: string };
  readonly output: Readonly<Record<string, unknown>>;
}
export interface ChangeCall {
  readonly id: string;
  /** Absent for a new record. */
  readonly before?: Readonly<Record<string, unknown>>;
  /** Absent for a deleted one. */
  readonly after?: Readonly<Record<string, unknown>>;
}

/** What the code of a hook does. An inside hook of the app cannot have it: there, the action says it. */
export interface HookEffects {
  readonly writes?: readonly string[];
  readonly calls?: readonly string[];
  readonly emits?: readonly string[];
}
interface OfEach<R extends Rounds> {
  /** Each way in which the code rounds with `ctx.round` and `ctx.divide`, by a name such as "price". */
  readonly rounds?: R;

  /** The IDs of hooks that run after this one. One that nobody has is no mistake. */
  readonly before?: readonly string[];
  /** The IDs of hooks that run ahead of this one. */
  readonly after?: readonly string[];
}
interface BeforeHook<R extends Rounds> extends OfEach<R> {
  /** The name of an action. */
  readonly on: string;
  readonly at: "before";
  /** If it fails, the action goes on without it. So never for a hook that is there to refuse something. */
  readonly optional?: boolean;
  // biome-ignore lint/suspicious/noConfusingVoidType: a hook that changes nothing has no return.
  run(ctx: BeforeContext<keyof R & string>, call: BeforeCall): Promise<{ readonly input: unknown } | void>;
}
interface InsideHook<R extends Rounds> extends OfEach<R>, HookEffects {
  /** The name of an action. */
  readonly on: string;
  readonly at: "inside";
  run(ctx: ActionContext<keyof R & string>, call: InsideCall): Promise<void>;
}
interface ChangeHook<R extends Rounds> extends OfEach<R>, HookEffects {
  /** A collection, a dot and a field. */
  readonly on: string;
  readonly at: "change";
  /** A role of the app, and only in a hook of the app. */
  readonly runsAs?: string;
  run(ctx: ActionContext<keyof R & string>, call: ChangeCall): Promise<void>;
}
/** Only a before hook runs until now, so the types offer no other one. */
export type HookCode<R extends Rounds = Rounds> = BeforeHook<R>;

export type HookDefinition = { readonly kind: "hook"; readonly id: string } & (
  | BeforeHook<Rounds>
  | InsideHook<Rounds>
  | ChangeHook<Rounds>
);

/** `id` is the key of the plugin, or `app`, then a dot and a word of lowercase letters, digits and hyphens. */
export function defineHook<const R extends Rounds = NoRounds>(id: string, code: HookCode<R>): HookDefinition {
  // Without running a getter. A hook with one is refused later.
  const entries = Object.getOwnPropertyDescriptors(Object(code) as object);
  const hook = Object.defineProperties({}, { ...entries, ...Object.getOwnPropertyDescriptors({ kind: "hook", id }) });
  return noteDefinition("hook", id, hook as HookDefinition);
}
