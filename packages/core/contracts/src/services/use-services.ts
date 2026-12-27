// Gives services to one piece of code: one run of a route, one try of an action, or one hook.
import { roundingBy } from "../amounts/amounts.ts";
import { type Log, type Measure, noLog, noMeasure } from "../app-log.ts";
import { safeText, safeValue } from "../safe-text.ts";
import type { ServiceDefinition, ServiceInput, UseService } from "./define-service.ts";
import type { SingletonDefinition } from "./define-singleton.ts";

/** The services that an app has. */
export interface AppServices {
  /** What `use` gives for this one: itself, or its stand-in in a test. Nothing for one that the app does not have. */
  find(service: ServiceDefinition): ServiceDefinition | undefined;
  /** What `create` of this one returned, or its stand-in. It is made now if nobody has used it. Nothing if the app has none. */
  give(singleton: SingletonDefinition): object | undefined;
  /** Where the code that has these services writes. A plugin has one of its own. */
  readonly log: Log;
  readonly measure: Measure;
  /**
   * What the code of this owner finds, `app` or the key of a plugin: its own alone. Those of a plugin are private to it, and
   * so are those of the app.
   */
  of(owner: string): AppServices;
}
export const noServices: AppServices = {
  find: () => undefined,
  give: () => undefined,
  log: noLog,
  measure: noMeasure,
  of: () => noServices,
};

export class ServiceError extends Error {
  readonly code: "service.not_offered" | "service.invalid" | "service.circular" | "service.too_slow" | "service.closed";

  constructor(code: ServiceError["code"], message: string) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
  }
}

/**
 * Whoever calls this owns `data` and `can`, with its rights and its limits. Nobody else may get what it gives. `rounding` makes the two
 * functions with which a service rounds.
 */
export function makeUse(
  services: AppServices,
  { data, can }: Pick<ServiceInput, "data" | "can">,
  rounding = roundingBy,
): UseService {
  const given = new Map<ServiceDefinition, object>();
  const use = <Given extends object>(asked: ServiceDefinition<Given> | SingletonDefinition<Given>): Given => {
    if (isSingleton(asked)) {
      const made = services.give(asked);
      if (made === undefined) {
        throw notOffered(asked);
      }
      return made as Given;
    }
    const found = isService(asked) ? services.find(asked) : undefined;
    if (found === undefined) {
      throw notOffered(asked);
    }
    const service =
      given.get(found) ??
      madeLater(found, () =>
        found.create(
          Object.freeze({
            data,
            can,
            use,
            log: services.log,
            measure: services.measure,
            ...rounding(`The service ${safeText(found.name)}`, found.rounds ?? {}),
          }),
        ),
      );
    given.set(found, service);
    return service as Given;
  };
  return use;
}

/** An object that makes the service when the first of its methods is called. So two services can use each other. */
function madeLater({ name }: ServiceDefinition, create: () => object): object {
  let methods: Readonly<Record<string, (...given: unknown[]) => unknown>> | undefined;
  let isBeingMade = false;
  const made = () => {
    if (methods !== undefined) {
      return methods;
    }
    if (isBeingMade) {
      const message = `The service ${safeText(name)} is called while it is being made, by a service that it calls itself.`;
      throw new ServiceError("service.circular", `${message} Call the other one inside a method.`);
    }
    isBeingMade = true;
    try {
      methods = methodsIn(name, create());
      return methods;
    } finally {
      isBeingMade = false;
    }
  };
  const call =
    (method: string) =>
    (...given: unknown[]) => {
      const all = made();
      if (!Object.hasOwn(all, method)) {
        const there = Object.keys(all).map(safeText).join(", ");
        throw new TypeError(`The service ${safeText(name)} has no method ${safeValue(method)}. It has: ${there}.`);
      }
      return all[method]?.(...given);
    };
  return new Proxy(Object.freeze({}), {
    // JavaScript itself asks for these two, of anything that is returned, awaited or written as JSON.
    get: (_, method) =>
      typeof method !== "string" || method === "then" || method === "toJSON" ? undefined : call(method),
  });
}

function methodsIn(name: string, value: unknown): Readonly<Record<string, (...given: unknown[]) => unknown>> {
  const entries = typeof value === "object" && value !== null ? Object.entries(value) : [];
  const others = entries.filter(([, method]) => typeof method !== "function").map(([method]) => safeText(method));
  if (entries.length === 0 || others.length > 0) {
    const what = others.length > 0 ? `something else than methods: ${others.join(", ")}` : "no methods";
    throw new ServiceError("service.invalid", `The function of the service ${safeText(name)} returned ${what}.`);
  }
  return Object.fromEntries(entries) as Readonly<Record<string, (...given: unknown[]) => unknown>>;
}

export const isService = (value: unknown): value is ServiceDefinition =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === "service";

export const isSingleton = (value: unknown): value is SingletonDefinition =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === "singleton";

function notOffered(asked: unknown): ServiceError {
  if (!isService(asked) && !isSingleton(asked)) {
    return new ServiceError(
      "service.not_offered",
      `use() takes what was made with service() or singleton(), and not ${safeValue(asked)}.`,
    );
  }
  const message = `The app has no ${asked.kind} ${safeText(asked.name)} of its own. Those of a plugin are private to it`;
  return new ServiceError(
    "service.not_offered",
    `${message}, and one of the app has to be exported from a file in its folders, such as services/.`,
  );
}
