// Singletons as a kind of the registry: what is checked before the app starts.
import { defineKind, type EntryProblem, type RegistryEntry } from "../registry.ts";
import { safeText, safeValue } from "../safe-text.ts";
import type { Secret } from "../settings.ts";
import type { ServiceDefinition } from "./define-service.ts";
import type { SingletonDefinition } from "./define-singleton.ts";
import { nameForm, takenTwice } from "./service-kind.ts";

type Entry = RegistryEntry<SingletonDefinition>;

/** What following a reference gave. `fix` names the reference. */
export type FoundSecret =
  | { readonly ok: true; readonly secret: Secret }
  | { readonly ok: false; readonly reason: string; readonly fix: string };

export interface AppWithSecrets {
  /** They share their names with the singletons. */
  readonly services: readonly RegistryEntry<ServiceDefinition>[];
  readonly isSecretReference: (text: unknown) => boolean;
  /** By its reference. What is not here was not looked for: a check reads nothing from outside, and a test fakes some. */
  readonly secrets: ReadonlyMap<string, FoundSecret>;
}
export interface KnownSingletons {
  has(singleton: SingletonDefinition): boolean;
}

export const singletonKind = defineKind<SingletonDefinition, KnownSingletons, AppWithSecrets>({
  kind: "singleton",
  fromPlugins: false, // Until a plugin has a place in its code for them.
  derive: () => [],
  manifest: () => ({}),
  check: (entries, app) => {
    // Two services with one name are named by their own kind.
    const services = app.services.filter(({ name }) => entries.some((entry) => entry.name === name));
    return [...entries.flatMap((entry) => problemsOf(entry, app)), ...takenTwice([...services, ...entries])];
  },
  notes: () => [],
  prepare: (entries) => new Set(entries.map(({ definition }) => definition)),
});

function problemsOf(
  { file, definition }: Entry,
  { isSecretReference, secrets }: Omit<AppWithSecrets, "services">,
): EntryProblem[] {
  const { name, create, close, secrets: references = {} } = definition;
  const where = [safeText(file)];
  const invalid = (message: string, fix: string): EntryProblem => ({ code: "service.invalid", message, where, fix });
  if (typeof name !== "string" || !nameForm.test(name)) {
    const fix = 'give it a name of letters, digits and "-" that begins with a small letter.';
    return [invalid(`A singleton has the name ${safeValue(name)}.`, fix)];
  }
  if (typeof create !== "function" || (close !== undefined && typeof close !== "function")) {
    const what = typeof create === "function" ? "close" : "create";
    return [invalid(`The singleton ${name} has no function ${what}.`, `write ${what} as a function.`)];
  }
  if (typeof references !== "object" || references === null) {
    return [invalid(`The secrets of the singleton ${name} are no object.`, 'write { url: "env:NAME" }.')];
  }
  return Object.entries(references).flatMap(([secret, reference]): EntryProblem[] => {
    const which = `its secret ${safeValue(secret)}`;
    if (!isSecretReference(reference)) {
      // The text itself is not shown: it can be the secret.
      const fix = 'write "env:" and the name of a variable, or "file:" and a full path.';
      return [invalid(`The singleton ${name} does not say where to find ${which}.`, fix)];
    }
    const found = secrets.get(reference);
    const message = `The singleton ${name} does not get ${which}`;
    return found === undefined || found.ok
      ? []
      : [{ code: "settings.secret_missing", message: `${message}: ${found.reason}.`, where, fix: found.fix }];
  });
}
