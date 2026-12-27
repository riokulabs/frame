// How an app developer changes a route that a plugin answers. Nothing here checks anything or throws: every mistake is
// reported at once when the app is prepared.
import type { Can } from "../can.ts";
import { noteDefinition } from "../noted.ts";
import type { UseService } from "../services/services.ts";
import type { Placeholder, RouteData, route } from "./define-route.ts";

/** Only these read. One that changes something would have saved its change before `after` runs. */
type ReadingAddress = `GET ${string}` | `QUERY ${string}`;

export interface AfterInput<Address extends string> {
  /** The parts of the address, as texts, by the names that stand behind a colon. */
  readonly params: { readonly [Name in Placeholder<Address>]: string };
  /** What stands behind the `?`, as texts. A name that stands there several times has a list. */
  readonly query: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** What this caller would get, if it is JSON. It has nothing that they may not read. Each `after` gets a copy. */
  readonly answer: Readonly<Record<string, unknown>> | undefined;
  /** The records that the caller may see. */
  readonly data: RouteData;
  /** Whether the caller has a right: `if (await can("line.read", "price"))`. */
  readonly can: Can;
  /** Gives a service that has the same `data`. */
  readonly use: UseService;
}

export interface ExtendCode<Address extends string> {
  /**
   * Runs if the route succeeds, with the rights of the caller. What it returns takes the place of the value, and the status
   * and the headers stay. `reply` changes them too. If it returns nothing, the answer stays as it was.
   */
  after(input: AfterInput<Address>): unknown;
}

/** What `extend` returns. Whoever prepares the app checks what stands in `written`. */
export interface ExtendDefinition {
  readonly kind: "extend";
  /** The method and the address, such as "GET /api/v1/invoices/:id". */
  readonly name: string;
  readonly written: object;
  /** Rises with each one that is made. A file does not say in which order it exports things. */
  readonly order: number;
}

/** What `remove` returns. */
export interface RemoveDefinition {
  readonly kind: "remove";
  readonly name: string;
}

let made = 0;

/** Adds to the answer of a route that only reads. Several can add to one, in the order of their files. */
export function extend<const Address extends ReadingAddress>(
  address: Address,
  code: ExtendCode<Address>,
): ExtendDefinition {
  made += 1;
  return noteDefinition("extend", address, { kind: "extend", name: address, written: code, order: made });
}

/**
 * Puts a route of your own in the place of one that is there. Its rights are those that stand here. The action behind the
 * old one can still run in other ways, by whoever has the right to it.
 */
export const replace: typeof route = (address, code) =>
  noteDefinition("replace", address, { kind: "replace", name: address, written: code });

/** Closes the address. The action behind it can still run in other ways, by whoever has the right to it. */
export function remove(address: string): RemoveDefinition {
  return noteDefinition("remove", address, { kind: "remove", name: address });
}
