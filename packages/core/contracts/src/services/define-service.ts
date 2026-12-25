// How an app developer writes a service: code that routes, actions, hooks and other services share. Nothing here checks
// anything or throws: every mistake is reported at once when the app is prepared.
import type { Data } from "../data-access.ts";
import { noteDefinition } from "../noted.ts";
import type { SingletonDefinition } from "./define-singleton.ts";

/** What a service gets: only what the piece of code that uses it may do itself. */
export interface ServiceInput {
  /** With the rights of whoever calls, and inside the same transaction. In a route that only reads, it can only read. */
  readonly data: Data;
  readonly use: UseService;
}

/** A service has methods and nothing else, because it is made only when the first of them is called. */
type OnlyMethods<Methods> = {
  readonly [Name in keyof Methods]: Methods[Name] extends (...given: never) => unknown ? unknown : never;
};

/** What `service` returns. Whoever prepares the app checks it. */
export interface ServiceDefinition<Methods extends object = object> {
  readonly kind: "service";
  readonly name: string;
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
): ServiceDefinition<Methods> {
  return noteDefinition("service", name, { kind: "service", name, create });
}
