// Singletons as a kind of the registry: what is checked before the app starts.
import { defineKind, type EntryProblem, type RegistryEntry } from "../registry.ts";
import { safeText, safeValue } from "../safe-text.ts";
import type { Secret } from "../settings.ts";
import type { ServiceDefinition } from "./define-service.ts";
import type { SingletonDefinition } from "./define-singleton.ts";
import { broughtByOthers, byOwner, nameForm, takenTwice } from "./service-kind.ts";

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
  /** Nothing if this owner has none. `app`, or the key of a plugin. */
  find(owner: string, singleton: SingletonDefinition): SingletonDefinition | undefined;
}

/** What `create` gets beside its secrets. */
const taken: readonly string[] = ["settings", "log", "measure"];

export const singletonKind = defineKind<SingletonDefinition, KnownSingletons, AppWithSecrets>({
  kind: "singleton",
  fromPlugins: true, // Its manifest says what stands in `pluginKinds`.
  derive: () => [],
  manifest: () => ({}),
  check: (entries, app) => {
    // Two services with one name are named by their own kind.
    const services = app.services.filter(({ name }) => entries.some((entry) => entry.name === name));
    return [
      ...entries.flatMap((entry) => problemsOf(entry, app)),
      ...takenTwice([...services, ...entries]),
      ...broughtByOthers(entries),
    ];
  },
  notes: () => [],
  prepare: (entries) => ({ find: byOwner(entries) }),
});

function problemsOf(
  { file, definition, owner }: Entry,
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
  if (owner !== "app" && definition.secrets !== undefined) {
    const message = `The singleton ${name} of the plugin ${safeText(owner)} names secrets, and only the app can do that.`;
    return [invalid(message, "take them out. It gets the settings of its plugin: create: ({ settings }) => ...")];
  }
  if (typeof references !== "object" || references === null) {
    return [invalid(`The secrets of the singleton ${name} are no object.`, 'write { url: "env:NAME" }.')];
  }
  return Object.entries(references).flatMap(([secret, reference]): EntryProblem[] => {
    const which = `its secret ${safeValue(secret)}`;
    if (taken.includes(secret)) {
      const fix = "give it another name.";
      return [invalid(`The singleton ${name} has a secret with the name ${secret}, which stands there already.`, fix)];
    }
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
