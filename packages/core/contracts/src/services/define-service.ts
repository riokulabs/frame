// How an app developer writes a service: code that routes, actions, hooks and other services share. Nothing here checks
// anything or throws: every mistake is reported at once when the app is prepared.
import type { NoRounds, RoundingCode, Rounds } from "../amounts/amounts.ts";
import type { Log, Measure } from "../app-log.ts";
import type { Can } from "../can.ts";
import type { Data } from "../data-access.ts";
import { copyWith } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";
import type { SingletonDefinition } from "./define-singleton.ts";

/** What a service gets: only what the piece of code that uses it may do itself. It rounds by its own `rounds` alone. */
export interface ServiceInput<Names extends string = never> extends RoundingCode<Names> {
  /** With the rights of whoever calls, and inside the same transaction. In a route that only reads, it can only read. */
  readonly data: Data;
  /** Whether whoever calls has a right: `if (await can("line.read", "price"))`. It throws where a role reads in place of a person. */
  readonly can: Can;
  readonly use: UseService;
  /** Each entry has the number of the request by itself. */
  readonly log: Log;
  /** Runs a function, and the line of a slow request says how long that took: `measure("mail company", () => fetch(url))`. */
  readonly measure: Measure;
}

/** A service has methods and nothing else, because it is made only when the first of them is called. */
type OnlyMethods<Methods> = {
  readonly [Name in keyof Methods]: Methods[Name] extends (...given: never) => unknown ? unknown : never;
};

/** What `service` returns. Whoever prepares the app checks it. */
export interface ServiceDefinition<Methods extends object = object> {
  readonly kind: "service";
  readonly name: string;
  readonly rounds?: Rounds;
  readonly create: (input: ServiceInput) => Methods;
}

/** It needs no `this`. */
export interface UseService {
  /** Gives the service for the piece of code that asks, at once. */
  <Methods extends object>(service: ServiceDefinition<Methods>): Methods;
  /** Gives what is made once for the whole app: what its `create` returned, or the promise of it. */
  <Given extends object>(singleton: SingletonDefinition<Given>): Given;
}

/**
 * `create` runs once for each piece of code that uses the service, such as one run of a route or one try of an action. So
 * what it keeps is never seen by another request.
 */
export function service<Methods extends object>(
  name: string,
  create: (input: ServiceInput) => Methods & OnlyMethods<Methods>,
): ServiceDefinition<Methods>;
/** `rounds` has each way in which the code rounds, by a name such as "tax". Whoever uses the service says nothing about it. */
export function service<Methods extends object, const R extends Rounds = NoRounds>(
  name: string,
  options: { readonly rounds: R },
  create: (input: ServiceInput<keyof R & string>) => Methods & OnlyMethods<Methods>,
): ServiceDefinition<Methods>;
export function service(name: string, ...given: readonly unknown[]): ServiceDefinition {
  const [options, create] = given.length > 1 ? given : [{}, given[0]];
  // Whatever is wrong in the options stays there to be found.
  const others = typeof options === "object" && options !== null ? options : { rounds: options };
  return noteDefinition(
    "service",
    name,
    copyWith(others, { kind: "service", name, create }) as unknown as ServiceDefinition,
  );
}
