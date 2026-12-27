// How an app developer loads something that many routes need, once and before their code. Nothing here checks anything or
// throws: every mistake is reported at once when the app is prepared, with the route that lists it.
import type { Can } from "../can.ts";
import type { UseService } from "../services/services.ts";
import type { RouteData } from "./define-route.ts";

export interface LoadInput<Params extends string> {
  /** The parts of the address that `params` names, as texts. The route has checked them. */
  readonly params: { readonly [Name in Params]: string };
  /**
   * What the code of the route may see: with the rights of the caller, with `runsAs` with those of that role, and nothing
   * in an open route without a role. So one route can find a record, and another one not.
   */
  readonly data: RouteData;
  /** Whether whoever asks has a right. It throws in a route with `runsAs`. */
  readonly can: Can;
  /** Gives a service that has the same `data`, so it changes nothing here. */
  readonly use: UseService;
}

/** What `load` returns, for the list `load` of a route. */
export interface Load<Name extends string = string, Params extends string = string, Value = unknown> {
  readonly kind: "load";
  readonly name: Name;
  readonly params: readonly Params[];
  get(input: LoadInput<Params>): Value;
}

interface LoadCode<Params extends string, Value> {
  /** The names of the parts of the address that it needs. A route without one of them does not start. */
  readonly params?: readonly Params[];
  /**
   * Its result is what the code of the route gets under the name. If it refuses or throws, such as `data.project.get` for a
   * record that is not there, that is the answer, and the code of the route does not run.
   *
   * It only reads, also in a route with `writes`, and it locks nothing. Somebody else can change the record before the code
   * of the route does. Whoever decides something by it reads it again there, with `lock`.
   */
  get(input: LoadInput<Params>): Value;
}

/** Loads something before the code of each route that lists it, such as the project in the address. */
export const load = <const Name extends string, Value, const Params extends string = never>(
  name: Name,
  { params = [], get }: LoadCode<Params, Value>,
): Load<Name, Params, Value> => ({ kind: "load", name, params, get });

/** What the code of a route gets from its list. */
export type Loaded<Loads extends readonly Load[]> = {
  readonly [One in Loads[number] as One["name"]]: Awaited<ReturnType<One["get"]>>;
};
