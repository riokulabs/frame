// How an app developer writes one rule around many routes. Nothing here checks anything or throws: every mistake is
// reported at once when the app is prepared.
import type { Log, Measure } from "../app-log.ts";
import type { Can } from "../can.ts";
import { noteDefinition } from "../noted.ts";
import type { UseService } from "../services/services.ts";
import type { Placeholder, RequestLimitText, RouteData, RouteVisitor } from "./define-route.ts";

/** What a rule gets for each request. */
export interface AroundInput<Address extends string = string> {
  /** The parts of the address of the rule, as texts. */
  readonly params: { readonly [Name in Placeholder<Address>]: string };
  /** The records that the caller may see. Nothing on an open route, which has no caller whose rights could count. */
  readonly data: RouteData | undefined;
  /** Whether the caller has a right: `if (await can("line.read", "price"))`. On an open route the answer is no. */
  readonly can: Can;
  /** The member who is signed in. Nothing for a token, and on an open route that does not ask for it. */
  readonly who: RouteVisitor | undefined;
  /** The ID of the company. Nothing on an open route that does not ask who is signed in. */
  readonly workspace: string | undefined;
  /** When the request came, such as "2026-12-25T09:00:00.000Z". */
  readonly now: string;
  readonly use: UseService;
  /** Each entry has the number of this request by itself. */
  readonly log: Log;
  /** Runs a function, and the line of a slow request says how long that took: `measure("mail company", () => fetch(url))`. */
  readonly measure: Measure;
  readonly route: {
    readonly method: string;
    /** As it stands in the code, such as "/invite/:token", and never what somebody typed. So it can go into a log. */
    readonly address: string;
  };
}

/** What `next` gives, also if the route refused or failed. */
export interface AroundAnswer {
  readonly status: number;
  /** Such as "access.denied", if the route or a later rule refused or failed. */
  readonly code?: string;
  /** By their names in small letters. What is changed here is sent. */
  readonly headers: Record<string, string | string[]>;
  /** A copy of what the route returned, if it is sent as JSON. */
  readonly value?: unknown;
}

export interface AroundOptions<Address extends string = string> {
  /** Only members with one of these get past the rule. The rights of the route itself are checked after that. */
  readonly roles?: readonly [string, ...string[]];
  /** For each member, each token by itself, and each sender where nobody is signed in. All routes of the rule count together. */
  readonly limit?: RequestLimitText;
  /**
   * What has one count together, in place of each caller by itself: the whole company, or all requests of the company for
   * which this gives the same text. If it gives nothing, the request counts for its caller.
   */
  readonly by?: "company" | ((input: AroundInput<Address>) => string | undefined | Promise<string | undefined>);
}

/**
 * Runs around the route. `next` goes on to it, and never throws. Returning nothing after that passes its answer on, and any
 * other value takes its place. A value without `next` is the answer, and the route does not run.
 */
export type AroundCode<Address extends string = string> = (
  input: AroundInput<Address>,
  next: () => Promise<AroundAnswer>,
) => unknown;

/** What `around` returns. Whoever prepares the app checks what stands in `written`. */
export interface AroundDefinition {
  readonly kind: "around";
  /** The address, such as "/internal/*". */
  readonly name: string;
  readonly written: readonly unknown[];
  /** Rises with each one that is made. A file does not say in which order it exports things. */
  readonly order: number;
}

let made = 0;

/** `address`: "/internal/*" is this address and all below it, and "*" is every route. A method can stand in front. */
export function around<const Address extends string>(
  address: Address,
  ...written:
    | [options: AroundOptions<Address>]
    | [code: AroundCode<Address>]
    | [options: AroundOptions<Address>, code: AroundCode<Address>]
): AroundDefinition {
  made += 1;
  return noteDefinition("around", address, { kind: "around", name: address, written, order: made });
}
