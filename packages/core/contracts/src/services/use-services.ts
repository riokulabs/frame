// Gives services to one piece of code: one run of a route, one try of an action, or one hook.
import { safeText, safeValue } from "../safe-text.ts";
import type { ServiceDefinition, ServiceInput, UseService } from "./define-service.ts";

/** The services that an app has. */
export interface AppServices {
  /** What `use` gives for this one: itself, or its stand-in in a test. Nothing for one that the app does not have. */
  find(service: ServiceDefinition): ServiceDefinition | undefined;
}
export const noServices: AppServices = { find: () => undefined };

export class ServiceError extends Error {
  readonly code: "service.not_offered" | "service.invalid" | "service.circular";

  constructor(code: ServiceError["code"], message: string) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
  }
}

/** Whoever calls this owns `data`, with its rights and its limits. Nobody else may get what it gives. */
export function makeUse(services: AppServices, data: ServiceInput["data"]): UseService {
  const given = new Map<ServiceDefinition, object>();
  const use = <Methods extends object>(asked: ServiceDefinition<Methods>): Methods => {
    const found = isService(asked) ? services.find(asked) : undefined;
    if (found === undefined) {
      throw notOffered(asked);
    }
    const service = given.get(found) ?? madeLater(found, () => found.create(Object.freeze({ data, use })));
    given.set(found, service);
    return service as Methods;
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

function notOffered(asked: unknown): ServiceError {
  if (!isService(asked)) {
    return new ServiceError(
      "service.not_offered",
      `use() takes a service that was made with service(), and not ${safeValue(asked)}.`,
    );
  }
  const message = `The app has no service ${safeText(asked.name)} of its own. Those of a plugin are private to it`;
  return new ServiceError(
    "service.not_offered",
    `${message}, and one of the app has to be exported from a file in its folders, such as services/.`,
  );
}
