// Services as a kind of the registry: what is checked before the app starts, and what `use` finds in the running app.
import { defineKind, type EntryProblem, type RegistryEntry } from "../registry.ts";
import { safeText, safeValue } from "../safe-text.ts";
import type { ServiceDefinition } from "./define-service.ts";
import type { SingletonDefinition } from "./define-singleton.ts";
import { type AppServices, noServices, ServiceError } from "./use-services.ts";

type Entries = readonly RegistryEntry<ServiceDefinition | SingletonDefinition>[];

export const nameForm = /^[a-z][A-Za-z0-9-]{0,63}$/u;

export const serviceKind = defineKind<ServiceDefinition, AppServices, unknown>({
  kind: "service",
  fromPlugins: false, // Until a plugin has a place in its code for them.
  derive: () => [],
  manifest: () => ({}),
  check: (entries) => [...entries.flatMap(wrongForm), ...takenTwice(entries)],
  notes: () => [],
  prepare(entries) {
    const known = new Set(entries.map(({ definition }) => definition));
    return { ...noServices, find: (service) => (known.has(service) ? service : undefined) };
  },
});

function wrongForm({ file, definition: { name, create } }: RegistryEntry<ServiceDefinition>): EntryProblem[] {
  const problem = (message: string, fix: string): EntryProblem => ({
    code: "service.invalid",
    message,
    where: [safeText(file)],
    fix,
  });
  if (typeof name !== "string" || !nameForm.test(name)) {
    const message = `A service has the name ${safeValue(name)}.`;
    return [problem(message, 'give it a name of letters, digits and "-" that begins with a small letter.')];
  }
  return typeof create === "function"
    ? []
    : [problem(`The service ${name} has no function.`, `write service("${name}", ({ data }) => ({ ... })).`)];
}

/** One name is one thing: it stands in the log and in tests. */
export const takenTwice = (entries: Entries): EntryProblem[] =>
  [...Map.groupBy(entries, ({ definition }) => definition.name).values()]
    // One file can pass on what another one exports. That is the same service.
    .filter((same) => new Set(same.map(({ definition }) => definition)).size > 1)
    .map((same) => ({
      code: "service.taken",
      message: `${same.length} services have the name ${safeValue(same[0]?.definition.name)}.`,
      where: [...new Set(same.map(({ file }) => safeText(file)))],
      fix: "give each one a name of its own. It stands in tests and in the log.",
    }));

/** What a test puts in the place of a service. */
export interface ServiceFake {
  readonly service: ServiceDefinition;
  readonly methods: object;
}
/** What a test puts in the place of a singleton: what `use` gives then. */
export interface SingletonFake {
  readonly singleton: SingletonDefinition;
  readonly given: object;
}
export type Fake = ServiceFake | SingletonFake;

/** The same services with these stand-ins, for one app alone. */
export function withFakes(services: AppServices, fakes: readonly ServiceFake[]): AppServices {
  const standIns = new Map<ServiceDefinition, ServiceDefinition>();
  for (const { service, methods } of fakes) {
    if (services.find(service) === undefined) {
      const name = safeText(service.name);
      throw new ServiceError("service.not_offered", `fake() is for the service ${name}, and the app does not have it.`);
    }
    standIns.set(service, { ...service, create: () => methods });
  }
  return { ...services, find: (service) => standIns.get(service) ?? services.find(service) };
}
