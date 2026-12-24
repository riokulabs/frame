// How an app developer writes a route. Nothing here checks anything or throws: every mistake of all routes is reported
// at once when the app is prepared.
import type { Kinds } from "../action.ts";
import type { CollectionName, ReadCollection, ReadOf, Registry } from "../data-access.ts";
import type { Shapes } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";

/** The names behind a colon: `project` and `line` in "GET /projects/:project/lines/:line". */
type Placeholder<Address extends string> = Address extends `${string}/:${infer Rest}`
  ? Rest extends `${infer Name}/${infer More}`
    ? Name | Placeholder<`/${More}`>
    : Rest
  : never;

/** One that has no field in `params` is the text that stands in the address. */
export type RouteParams<Address extends string, Fields extends Shapes> = {
  readonly [Name in Placeholder<Address>]: Name extends keyof Fields ? Kinds[Fields[Name]["type"]] : string;
};

/** The records that the caller may see, by the name of the collection, such as `data.invoice`. */
export type RouteData = keyof Registry extends never
  ? { readonly [name: string]: ReadCollection }
  : { readonly [Name in CollectionName]: ReadOf<Name> };

export interface RouteInput<Address extends string, Fields extends Shapes, From> {
  readonly params: RouteParams<Address, Fields>;
  /** An open route has no caller whose rights could count, so it reads no records. */
  readonly data: From extends "anyone" ? never : RouteData;
}

export interface RouteCode<Address extends string, Fields extends Shapes, From extends "anyone" | undefined> {
  /** Who may call it. Without it, only members of the workspace. */
  readonly from?: From;
  /** Only members with one of these roles. One for members needs it if its method is not GET or QUERY. */
  readonly roles?: From extends "anyone" ? never : readonly [string, ...string[]];
  /** What a part of the address has to be. */
  readonly params?: Fields & { readonly [Name in Exclude<keyof Fields, Placeholder<Address>>]: never };
  /** What it returns is sent: a text as it is, nothing as 204, and any other value as JSON. */
  handle(input: RouteInput<Address, Fields, From>): unknown;
}

/** What `route` returns. Whoever prepares the app checks what stands in `written`. */
export interface RouteDefinition {
  readonly kind: "route";
  /** The method and the address, such as "GET /projects/:project". */
  readonly name: string;
  readonly written: object;
}

export function route<
  const Address extends string,
  const Fields extends Shapes = Record<never, never>,
  const From extends "anyone" | undefined = undefined,
>(address: Address, code: RouteCode<Address, Fields, From>): RouteDefinition {
  return noteDefinition("route", address, { kind: "route", name: address, written: code });
}
