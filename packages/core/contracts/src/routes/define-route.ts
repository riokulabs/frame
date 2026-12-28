// How an app developer writes a route. Nothing here checks anything or throws: every mistake of all routes is reported
// at once when the app is prepared.

import type { Kinds } from "../action.ts";
import type { ActionContext } from "../action-context.ts";
import type { NoRounds, RoundingCode, Rounds } from "../amounts/amounts.ts";
import type { Log, Measure } from "../app-log.ts";
import type { Can } from "../can.ts";
import type { Data, ListenData, ReadData } from "../data-access.ts";
import type { Shapes, Values } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";
import type { UseService } from "../services/services.ts";
import type { Load, Loaded } from "./define-load.ts";
import type { SignedBy } from "./signed.ts";
import type { OutputOf, StandardSchema, Unchecked } from "./standard-schema.ts";

/** The types of the framework, or a schema of another library. */
export type RouteFields = Shapes | StandardSchema;

/** The names behind a colon: `project` and `line` in "GET /projects/:project/lines/:line". */
export type Placeholder<Address extends string> = Address extends `${string}/:${infer Rest}`
  ? Rest extends `${infer Name}/${infer More}`
    ? Name | Placeholder<`/${More}`>
    : Rest
  : never;

/** One that has no field in `params` is the text that stands in the address. */
export type RouteParams<Address extends string, Fields extends RouteFields> = Fields extends StandardSchema
  ? OutputOf<Fields>
  : Fields extends Shapes
    ? { readonly [Name in Placeholder<Address>]: Name extends keyof Fields ? Kinds[Fields[Name]["type"]] : string }
    : never;

/** Nothing, if the route does not say what it takes there. */
export type RouteValues<Fields extends RouteFields | undefined> = Fields extends StandardSchema
  ? OutputOf<Fields>
  : Fields extends Shapes
    ? Readonly<Values<Fields>>
    : undefined;

/** The records that the caller may see, by the name of the collection, such as `data.invoice`. */
export type RouteData = ReadData;

/** The member of this company who is signed in. */
export interface RouteVisitor {
  readonly id: string;
  /** Nothing, if they have none. */
  readonly name?: string;
}

/** What stands between the brackets of `route`, as types. */
export interface RouteTypes {
  readonly address: string;
  readonly params: RouteFields;
  readonly query: RouteFields | undefined;
  readonly body: RouteFields | undefined;
  readonly from: "anyone" | SignedBy | undefined;
  readonly who: "optional" | undefined;
  readonly writes: readonly string[] | undefined;
  readonly runsAs: string | undefined;
  readonly rounds: Rounds;
  readonly load: readonly Load[];
}
type Changes<Of extends RouteTypes, Then, Otherwise> = Of["writes"] extends readonly string[] ? Then : Otherwise;
/** An open route has no caller whose rights could count. So it reads records only with a role. */
type MayRead<Of extends RouteTypes> = Of["from"] extends "anyone" | SignedBy
  ? Of["runsAs"] extends string
    ? true
    : false
  : true;
type Reading = `GET ${string}` | `QUERY ${string}`;
/** Only a GET for members can answer with a stream of changes. */
type WhatItReads<Of extends RouteTypes> = Of["address"] extends `GET ${string}`
  ? Of["from"] extends "anyone" | SignedBy
    ? RouteData
    : ListenData
  : RouteData;

/** What is saved with an answer has to be known before it is sent, and nobody knows that of a `Response`. */
type NoResponse =
  | string
  | number
  | boolean
  | null
  | undefined
  // biome-ignore lint/suspicious/noConfusingVoidType: a route that answers nothing has no return.
  | void
  // Without `then`, a promise of one would fit here.
  | (object & { readonly bodyUsed?: never; readonly then?: never });

export interface RouteInput<Of extends RouteTypes> extends RoundingCode<keyof Of["rounds"] & string> {
  readonly params: RouteParams<Of["address"], Of["params"]>;
  /** What stands behind the `?`. */
  readonly query: RouteValues<Of["query"]>;
  readonly body: RouteValues<Of["body"]>;
  /** What the caller may see, or with `runsAs` what that role may see. An open route without a role reads no records. */
  readonly data: MayRead<Of> extends true ? Changes<Of, Data, WhatItReads<Of>> : never;
  /**
   * Whether the caller has a right: `if (await can("line.read", "price"))`. It needs `await`: if you forget it, the request
   * fails. A route with `runsAs` has none, because there `data` has the rights of the role.
   */
  readonly can: Of["runsAs"] extends string ? undefined : Can;
  /** With `writes`, as in the `ctx` of an action. */
  readonly run: Changes<Of, ActionContext["run"], undefined>;
  readonly later: Changes<Of, ActionContext["later"], undefined>;
  readonly emit: Changes<Of, ActionContext["emit"], undefined>;
  readonly newId: Changes<Of, ActionContext["newId"], undefined>;
  /** When the request began. */
  readonly now: Changes<Of, string, undefined>;
  /** Gives a service that has the same `data` as this route. */
  readonly use: UseService;
  /** Each entry has the number of this request by itself. */
  readonly log: Log;
  /** Runs a function, and the line of a slow request says how long that took: `measure("mail company", () => fetch(url))`. */
  readonly measure: Measure;
  /**
   * The whole address of a path of the app, for a page or a mail, such as "https://app.example.com/projects/7". With many
   * companies it leads to that of the request, however the request has named it.
   */
  linkTo(path: `/${string}`): string;
  /** Nothing, if nobody of this company is signed in. It gives no rights. */
  readonly who: Of["who"] extends "optional" ? RouteVisitor | undefined : undefined;
}

/** What a signed message says. No header, no part of the address: whoever sends it again could change them. */
export interface SignedMessage<Body> {
  readonly body: Body;
  /** That of the scheme, if it has one. */
  readonly id: string | undefined;
}
type ForSigned<Of extends RouteTypes, Then> = Of["from"] extends SignedBy ? Then : never;

/** How often, such as "60 per minute". */
export type RequestLimitText = `${number} per ${"minute" | "hour" | "day"}`;

export interface RouteCode<Of extends RouteTypes> {
  /**
   * Who may call it: `"anyone"`, or whoever signs with a secret, with `signed`. Without it, only members of the workspace.
   * Only the body is signed, never the address: whoever sends a message again can change `params` and `query`.
   */
  readonly from?: Of["from"];
  /** Of the signed messages, those that nobody needs. They get 204, and nothing else runs. Nobody has checked the body yet. */
  readonly ignore?: ForSigned<
    Of,
    (message: SignedMessage<Of["body"] extends Unchecked<infer Body> ? Body : unknown>) => boolean
  >;
  /** The ID of the company that a signed message is for. Without it, the one of the address. */
  readonly workspace?: ForSigned<Of, (message: SignedMessage<RouteValues<Of["body"]>>) => string | null | undefined>;
  /**
   * The ID of a signed message, of 1 to 190 characters. A second one with the same ID changes nothing and gets the first
   * answer. `false`: each message counts by itself. A signed route with `writes` has to say one of the two.
   */
  readonly once?: ForSigned<
    Of,
    Changes<Of, false | ((message: SignedMessage<RouteValues<Of["body"]>>) => string | null | undefined), never>
  >;
  /** For an open page with GET that greets whoever is signed in. */
  readonly who?: Of["who"] &
    (Of["from"] extends "anyone" ? (Of["address"] extends `GET ${string}` ? unknown : never) : never);
  /**
   * The collections or fields that it changes. It is an action then: all of it is saved or nothing, the history says who did
   * it, and nobody may call it until a role allows `action`. It can run up to three times, so it calls no other server.
   */
  readonly writes?: Of["writes"] & (Of["address"] extends Reading ? never : unknown);
  /** The name of that action, such as "invoice.send". Roles and the history use it. */
  readonly action?: Changes<Of, string, never>;
  /**
   * The role that reads and changes in place of the caller, who still has to be allowed to call the route. It counts for this
   * code and the services that it uses, and for no rule around it. A record that an `id()` names has to be there for the
   * caller, unless the field says `asRole`.
   */
  readonly runsAs?: Of["runsAs"];
  /** Each way in which the code rounds with `round` and `divide`, by a name such as "price". */
  readonly rounds?: Of["rounds"];
  /** The actions that it runs with `run`. */
  readonly calls?: Changes<Of, readonly string[], never>;
  /** The events that it emits with `emit`, such as "invoice.sent". */
  readonly emits?: Changes<Of, readonly string[], never>;
  /** Only members with one of these roles. One for members needs it if its method is not GET or QUERY, unless it has `writes`. */
  readonly roles?: Of["from"] extends "anyone" | SignedBy ? never : readonly [string, ...string[]];
  /**
   * For each member, each token by itself, and each sender where nobody is signed in. Without it, a route that is open to
   * anybody has "60 per minute".
   */
  readonly limit?: RequestLimitText;
  /** What a part of the address has to be. */
  readonly params?: Of["params"] &
    (Of["params"] extends StandardSchema
      ? unknown
      : { readonly [Name in Exclude<keyof Of["params"], Placeholder<Of["address"]>>]: never });
  /** What may stand behind the `?`. Anything else there is refused. */
  readonly query?: Of["query"];
  /** `ignore`: values behind the `?` that `query` does not name are no mistake. The code does not see them. */
  readonly otherQuery?: "ignore";
  /**
   * What `load` gave, such as `project`. Each one runs right before this code, in this order, and its result stands beside
   * `params` under its name. In a route with `writes`, that is inside the transaction, and again with each try.
   */
  readonly load?: Of["load"] &
    (Of["load"][number]["params"][number] extends Placeholder<Of["address"]> ? unknown : never);
  /** What the body has to be, which is JSON. Without it, a request with a body is refused. */
  readonly body?: Of["body"] & (Of["address"] extends `GET ${string}` ? never : unknown);
  /**
   * What it returns is sent: a text as it is, nothing as 204, and any other value as JSON. `html`, `reply` and `redirect`
   * say more, and a `Response` is sent as it is. Of one that `fetch` gave, the status, the body and the headers that
   * describe the body are sent. For more of them, make a `Response` of your own. With `writes`, it cannot be a `Response`,
   * and an answer with a status from 400 on saves nothing.
   */
  handle(input: RouteInput<Of> & Loaded<Of["load"]>): Changes<Of, NoResponse | Promise<NoResponse>, unknown>;
}

/** What `route` returns. Whoever prepares the app checks what stands in `written`. */
export interface RouteDefinition {
  /** `replace`: it stands in the place of a route of a plugin. */
  readonly kind: "route" | "replace";
  /** The method and the address, such as "GET /projects/:project". */
  readonly name: string;
  readonly written: object;
}

export function route<
  const Address extends string,
  const Params extends RouteFields = Record<never, never>,
  const Query extends RouteFields | undefined = undefined,
  const Body extends RouteFields | undefined = undefined,
  const From extends "anyone" | SignedBy | undefined = undefined,
  const Who extends "optional" | undefined = undefined,
  const Writes extends readonly string[] | undefined = undefined,
  const RunsAs extends string | undefined = undefined,
  const Rounding extends Rounds = NoRounds,
  const Loads extends readonly Load[] = readonly [],
>(
  address: Address,
  code: RouteCode<{
    address: Address;
    params: Params;
    query: Query;
    body: Body;
    from: From;
    who: Who;
    writes: Writes;
    runsAs: RunsAs;
    rounds: Rounding;
    load: Loads;
  }>,
): RouteDefinition {
  return noteDefinition("route", address, { kind: "route", name: address, written: code });
}
