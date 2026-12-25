// How an author defines a hook (RFC 23 rules 16 to 24 and 52). Nothing here checks anything or throws: a mistake is
// reported at the start, with all the others.
import type { ActionContext } from "../action-context.ts";
import type { ReadData } from "../data-access.ts";
import { noteDefinition } from "../noted.ts";

/** What a before hook gets. It only reads. */
export type BeforeContext = Pick<ActionContext, "now" | "settings" | "use"> & { readonly data: ReadData };

interface Refusing {
  /** Ends the hook and the action. The caller gets the message: 1 to 200 characters. */
  refuse(message: string): never;
}
export interface BeforeCall extends Refusing {
  readonly input: Readonly<Record<string, unknown>>;
}
export interface InsideCall extends BeforeCall {
  readonly target?: { readonly id: string };
  readonly output: Readonly<Record<string, unknown>>;
}
export interface ChangeCall extends Refusing {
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
interface Neighbors {
  /** The IDs of hooks that run after this one. One that nobody has is no mistake. */
  readonly before?: readonly string[];
  /** The IDs of hooks that run ahead of this one. */
  readonly after?: readonly string[];
}
interface BeforeHook extends Neighbors {
  /** The name of an action. */
  readonly on: string;
  readonly at: "before";
  /** If it fails, the action goes on without it. So never for a hook that is there to refuse something. */
  readonly optional?: boolean;
  // biome-ignore lint/suspicious/noConfusingVoidType: a hook that changes nothing has no return.
  run(ctx: BeforeContext, call: BeforeCall): Promise<{ readonly input: unknown } | void>;
}
interface InsideHook extends Neighbors, HookEffects {
  /** The name of an action. */
  readonly on: string;
  readonly at: "inside";
  run(ctx: ActionContext, call: InsideCall): Promise<void>;
}
interface ChangeHook extends Neighbors, HookEffects {
  /** A collection, a dot and a field. */
  readonly on: string;
  readonly at: "change";
  /** A role of the app, and only in a hook of the app. */
  readonly runsAs?: string;
  run(ctx: ActionContext, call: ChangeCall): Promise<void>;
}
export type HookCode = BeforeHook | InsideHook | ChangeHook;

export type HookDefinition = { readonly kind: "hook"; readonly id: string } & HookCode;

/** `id` is the key of the plugin, or `app`, then a dot and a word of lowercase letters, digits and hyphens. */
export function defineHook(id: string, code: HookCode): HookDefinition {
  // Without running a getter. A hook with one is refused later.
  const entries = Object.getOwnPropertyDescriptors(Object(code) as object);
  const hook = Object.defineProperties({}, { ...entries, ...Object.getOwnPropertyDescriptors({ kind: "hook", id }) });
  return noteDefinition("hook", id, hook as HookDefinition);
}
