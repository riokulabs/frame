// What plugins offer each other, and how they call it (RFC 8 rules 1 to 7).
import type { Settings } from "./settings.ts";

/** Each contract adds its capability here, under its name. */
// biome-ignore lint/suspicious/noEmptyInterface: only an interface can be added to from another package.
export interface Capabilities {}
export type CapabilityName = keyof Capabilities & string;

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Plain<T> = 0 extends 1 & T
  ? never // any
  : [Json] extends [T]
    ? [T] extends [Json | undefined]
      ? T
      : never // Json itself, but not unknown
    : T extends string | number | boolean | null | undefined
      ? T
      : T extends ((...args: never) => unknown) | (abstract new (...args: never) => unknown) | { prototype: unknown }
        ? never
        : T extends object
          ? keyof T extends never
            ? never
            : { [K in keyof T]: Plain<T[K]> } & NoAny<T>
          : never;
type NoAny<T> = { [K in keyof T as 0 extends 1 & T[K] ? K : never]-?: never }; // without it, an optional any passes
type Call<O, Before extends unknown[]> = 0 extends 1 & O
  ? never
  : O extends { input: infer I; output: infer R }
    ? 0 extends (1 & I) | (1 & R)
      ? never
      : true extends ([I] extends [never] ? true : I extends readonly unknown[] ? true : false)
        ? never
        : undefined extends R
          ? never
          : [I, I, R] extends [object, Plain<I>, Plain<R>]
            ? (...args: [...Before, input: I]) => Promise<R>
            : never
    : never;

export type Client<C> = { [M in keyof C]-?: Call<C[M], []> };
export type Service<C> = { [M in keyof C]-?: Call<C[M], [ctx: PluginContext]> };
export interface PluginContext {
  use<N extends CapabilityName>(name: N): Client<Capabilities[N]>;
  /** Those of this plugin, and of no other. */
  readonly settings: Settings;
}
