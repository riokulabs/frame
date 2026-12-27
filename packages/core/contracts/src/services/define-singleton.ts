// How an app developer writes something that is made once for the whole app, such as a client for another program. Nothing
// here checks anything or throws: every mistake is reported at once when the app is prepared.
import type { Log, Measure } from "../app-log.ts";
import { noteDefinition } from "../noted.ts";
import type { Secret, Settings } from "../settings.ts";

/** Where a secret is: in a variable, also one of `.env`, or in a file. Never the secret itself. */
export type SecretReference = `env:${string}` | `file:${string}`;
type References = Readonly<Record<string, SecretReference>>;

interface OfPlugin {
  /** Those of the plugin, for a singleton that a plugin brings. One of the app has none, and asking for them throws. */
  readonly settings: Settings;
  /** What it writes outside of a request has no number. */
  readonly log: Log;
  /** Runs a function, and the line of a slow request says how long that took: `measure("mail company", () => fetch(url))`. */
  readonly measure: Measure;
}

export interface SingletonCode<Named extends References, Given extends object> {
  /** One that is missing stops the start. */
  readonly secrets?: Named;
  /**
   * Runs at the first use, and never for a caller: it gets no records. `use` gives exactly what it returns. If it is
   * `async`, that is a promise, the same one for everybody. If it fails, the next use tries again.
   */
  readonly create: (given: { readonly [Name in keyof Named]: Secret } & OfPlugin) => Given;
  /** Runs when the app stops, after everything that could use it. It gets the thing itself, and never a promise. */
  readonly close?: (made: Awaited<Given>) => unknown;
}

/** What `singleton` returns. Whoever prepares the app checks it. */
export interface SingletonDefinition<Given extends object = object> {
  readonly kind: "singleton";
  readonly name: string;
  readonly secrets?: References;
  create(given: Readonly<Record<string, Secret>> | OfPlugin): Given;
  close?(made: Awaited<Given>): unknown;
}

/** It is shared by all requests. So nothing that belongs to one caller may be kept in it. */
export function singleton<const Named extends References = Record<never, never>, Given extends object = object>(
  name: string,
  code: SingletonCode<Named, Given>,
): SingletonDefinition<Given> {
  // Somebody without TypeScript can give anything, also nothing.
  const definition = { ...code, kind: "singleton", name } as unknown as SingletonDefinition<Given>;
  return noteDefinition("singleton", name, definition);
}
