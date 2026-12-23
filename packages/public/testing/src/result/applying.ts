// Which promises and operations of a capability apply to a provider (RFC 12 rules 13 and 14).
import semver from "semver";
import { baseOf, type Declared, type Since } from "../promises/promises.ts";

/** What is known before a promise runs. */
export interface Known {
  readonly capability: string;
  readonly provider: string;
  /** The exact version that the provider states, or nothing when it cannot be read. */
  readonly states?: string | undefined;
  /** Nothing when a package declares the capability, but its file of promises cannot be used. */
  readonly declared?: Declared | "nobody" | undefined;
}
export interface Applying {
  readonly promises: readonly (Since & { readonly state: "applies" | "later" | "earlier" })[];
  readonly operations: readonly (Since & { readonly state: "applies" | "later" })[];
}

/** Both in the order of the file, and empty when one of the two versions is not known. */
export function applying({ states, declared }: Known): Applying {
  if (states === undefined || declared === undefined || declared === "nobody") {
    return { promises: [], operations: [] };
  }
  const base = baseOf(states);
  const isLater = ({ since }: Since) => semver.gt(since, base);
  const applies = ({ since }: Since) => semver.satisfies(base, `^${since}`);
  return {
    promises: declared.promises.map((promise) => ({
      ...promise,
      state: applies(promise) ? "applies" : isLater(promise) ? "later" : "earlier",
    })),
    operations: declared.operations.map((operation) => ({
      ...operation,
      state: isLater(operation) ? "later" : "applies",
    })),
  };
}
