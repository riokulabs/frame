// Services as a kind of the registry: what is checked before the app starts, and what `use` finds in the running app.
import { readRounds } from "../amounts/amounts.ts";
import { defineKind, type EntryProblem, type RegistryEntry } from "../registry.ts";
import { safeText, safeValue } from "../safe-text.ts";
import type { ServiceDefinition } from "./define-service.ts";
import type { SingletonDefinition } from "./define-singleton.ts";
import { type AppServices, noServices, ServiceError } from "./use-services.ts";

type Entries = readonly RegistryEntry<ServiceDefinition | SingletonDefinition>[];

export const nameForm = /^[a-z][A-Za-z0-9-]{0,63}$/u;

export const serviceKind = defineKind<ServiceDefinition, AppServices, unknown>({
  kind: "service",
  fromPlugins: true, // Its manifest says what stands in `pluginKinds`.
  derive: () => [],
  manifest: () => ({}),
  check: (entries) => [...entries.flatMap(wrongForm), ...takenTwice(entries), ...broughtByOthers(entries)],
  notes: () => [],
  prepare(entries) {
    const known = byOwner(entries.map(asChecked));
    const of = (owner: string): AppServices => ({ ...noServices, find: (service) => known(owner, service), of });
    return of("app");
  },
});

/** With a copy of its `rounds`, so that nobody changes them in an app that runs. */
function asChecked(entry: RegistryEntry<ServiceDefinition>): RegistryEntry<ServiceDefinition> {
  const { original, definition } = entry;
  return definition.rounds === undefined
    ? entry
    : {
        ...{ ...entry, original: original ?? definition },
        definition: Object.freeze({ ...definition, rounds: readRounds(definition.rounds).rounds }),
      };
}

function wrongForm({ file, definition }: RegistryEntry<ServiceDefinition>): EntryProblem[] {
  const { name, create } = definition;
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
  const options = Object.entries(Object.getOwnPropertyDescriptors(definition)).filter(
    ([option]) => !["kind", "name", "create"].includes(option),
  );
  const inOptions = options.flatMap(([option, { value }]) =>
    option === "rounds"
      ? readRounds(value).faults.map(({ path, what, fix }) =>
          problem(`The service ${name}: ${["rounds", ...path].map(safeText).join(".")} ${what}.`, `${fix}.`),
        )
      : [problem(`The service ${name}: ${safeText(option)} is unknown.`, "take it out. Only rounds can stand there.")],
  );
  return typeof create === "function"
    ? inOptions
    : [
        ...inOptions,
        problem(`The service ${name} has no function.`, `write service("${name}", ({ data }) => ({ ... })).`),
      ];
}

/** The code of a plugin holds the original of its copy. So whoever asks with that gets the copy, which nobody can change. */
export function byOwner<Definition extends object>(entries: readonly RegistryEntry<Definition>[]) {
  const known = Map.groupBy(entries, ({ owner }) => owner);
  const ofOwners = new Map(
    [...known].map(([owner, own]) => [
      owner,
      new Map<unknown, Definition>(own.map(({ original, definition }) => [original ?? definition, definition])),
    ]),
  );
  return (owner: string, asked: Definition): Definition | undefined => ofOwners.get(owner)?.get(asked);
}

/** Whoever passes on what a plugin keeps for itself would open it by accident. */
export function broughtByOthers(entries: Entries): EntryProblem[] {
  const same = Map.groupBy(entries, ({ original, definition }) => original ?? definition);
  return [...same.values()].flatMap((all) => {
    const others = all.filter(({ owner }) => owner !== all[0]?.owner);
    const first = all[0];
    return first === undefined || others.length === 0
      ? []
      : [
          {
            code: "service.not_offered",
            message: `The ${first.kind} ${safeText(first.name)} stands in the code of several: ${[...new Set(all.map(({ owner }) => safeText(owner)))].join(", ")}. Those of a plugin are private to it.`,
            where: [...new Set(all.map(({ file }) => safeText(file)))],
            fix: "take it out where it was only imported, and ask the plugin for an action or a route in its place.",
          },
        ];
  });
}

/** One name is one thing of its owner: it stands in the log and in tests. */
export const takenTwice = (entries: Entries): EntryProblem[] =>
  [...Map.groupBy(entries, ({ owner, definition }) => JSON.stringify([owner, definition.name])).values()]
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
