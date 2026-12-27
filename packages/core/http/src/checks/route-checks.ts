// The checks before a route of the app gets a request. They are those before an edge, and an open route needs fewer.
import type { ActionAnswer, EdgeAnswer, EdgeRequest, Failure, ReceivedRequest } from "@unpublished/contracts";
import type { Links, OwnAnswer } from "../answer/answer.ts";
import type { ReadRequest } from "../request/request.ts";
import type { SiteRefusal } from "./cross-site.ts";
import type { Who } from "./who.ts";
import type { MeantWorkspace, NamedWorkspace } from "./workspace.ts";

/** Who calls a route for members, and in which workspace. */
export interface RouteMember<Asker> {
  readonly workspaceId: string;
  /** For links. */
  readonly name?: string;
  readonly asker: Asker;
  /**
   * Looks up anew who asks, with the sign-in or the token of this request, for an answer that lasts. It changes nothing, and
   * makes no sign-in longer. Absent on an open route.
   */
  readonly now?: AskerNow<Asker>;
}
/** The way of `memberOf` belongs to one request, and this one may be over for the database. */
export type AskerNow<Asker> = (
  memberOf: RouteCall<Asker>["memberOf"],
) => Promise<{ readonly member: RouteMember<Asker> } | { readonly failure: Failure }>;
/** What came behind the address. */
export interface RouteRequest extends ReceivedRequest, Pick<EdgeRequest, "query"> {
  /** What stands in `Idempotency-Key`, without its quotes. An empty text is none that counts, and gets a refusal. */
  readonly repeatKey?: string;
  /** Throws for an answer that cannot be sent. A route that changes records has to know that before they are saved. */
  check(answer: EdgeAnswer): void;
  /**
   * Each change goes through this. If the request is broken off after it, whoever asked hears that nobody knows the
   * outcome. For a request that is over, it begins nothing and never ends.
   */
  run<Answer extends ActionAnswer>(action: string, begin: () => Promise<Answer>): Promise<Answer>;
  /** The one that the address names, for a route that is open to anybody. It asks the database. */
  workspace(id?: string): Promise<NamedWorkspace>;
  readonly links: Links;
  /** The address that is counted. Throws if nobody can know it. */
  sender(): string;
  /** The code of a route begins that is no action, and may do something outside of the app. */
  beginOutside(): void;
}
export type RouteOutcome = (
  | {
      readonly status: number;
      readonly headers: Readonly<Record<string, string | string[]>>;
      readonly body?: string | ReadableStream<Uint8Array>;
      readonly failure?: undefined;
    }
  /** `headers` are those that the code around the route has added. */
  | { readonly failure: Failure; readonly headers?: Readonly<Record<string, string | string[]>> }
) & {
  /** What the caller hears if this cannot be sent. Without it, `system.unexpected`. */
  readonly codeIfUnsendable?: string;
};

/** One request for a route. All that it asks of the database goes through this object. */
export interface RouteCall<Asker> {
  /** As that of the server, for this request. */
  memberOf(user: string, workspaceId: string): Promise<Asker | undefined>;
  /** Without `member` for an open route, unless it asks who is signed in. */
  answer(request: RouteRequest, member?: RouteMember<Asker>): Promise<RouteOutcome>;
  /** Its answer could not be sent. The error is a `RefusedAnswer`, or it is one of the code that gives the pieces. */
  failed(error: unknown): void;
  /** Nothing can be asked through it any more. Only the first call counts: `left` if nobody waits for the answer. */
  end(how: "answered" | "left"): void;
}
export type RouteMatch<Asker> =
  /** `name` is that for the log. */
  | {
      readonly name: string;
      readonly isOpen: boolean;
      /** An open one that saves. A page of another website must not send to it in the name of its visitors. */
      readonly isOpenChange?: boolean;
      readonly asksWho?: boolean;
      begin(): RouteCall<Asker>;
    }
  | { readonly name?: undefined; readonly allowed: readonly string[] };
/** Finds the route for a method and the parts of an address. Nothing if there is nothing at this address. */
export type FindRoute<Asker> = (method: string, path: readonly string[]) => RouteMatch<Asker> | undefined;

export interface PassedToRoute<Asker> {
  readonly request: ReadRequest;
  readonly call: RouteCall<Asker>;
  readonly member?: RouteMember<Asker>;
  readonly namedWorkspace: RouteRequest["workspace"];
  readonly links: Links;
  readonly headers: Readonly<Record<string, string>>;
}

export interface RouteChecks<Asker> {
  readonly match: RouteMatch<Asker>;
  readonly request: ReadRequest;
  /** In development, without the cookie of the link: unless the app knows the sign-in, they hear only `ready`. */
  readonly maybeStranger: boolean;
  readonly ready: OwnAnswer;
  readonly headers: Readonly<Record<string, string>>;
  readonly failed: (failure: Failure) => Answered;
  readonly checkSite: (request: ReadRequest) => SiteRefusal | undefined;
  /** For whoever brings no sign-in and saves something all the same. */
  readonly checkSiteOfAnybody: (request: ReadRequest) => SiteRefusal | undefined;
  readonly whoIs: () => Promise<Who<Asker>>;
  readonly meantWorkspace: (
    who: Exclude<Who<Asker>, { readonly kind: "nobody" }>,
    memberOf: RouteCall<Asker>["memberOf"],
  ) => Promise<MeantWorkspace<Asker>>;
  readonly namedWorkspace: RouteRequest["workspace"];
  readonly links: Links;
}

/** What a request gets in place of the code that it asked for. */
export interface Answered {
  readonly answer: OwnAnswer;
  /** The code, if this answer says no. The log needs it, so nobody can leave it out without a word. */
  readonly failure: string | undefined;
  /** In development, whoever asked did not use the link. The answer looks like a success, so the developer is told. */
  readonly isStranger?: true;
}
type Checked<Asker> = { readonly routed: PassedToRoute<Asker> } | Answered;

/** `routed`, or the answer that the request gets in its place. */
export async function checkForRoute<Asker>(checks: RouteChecks<Asker>): Promise<Checked<Asker>> {
  const { match, maybeStranger, ready } = checks;
  // A stranger who is told of a sign-in or of a method would learn that there is an app.
  const isForMembers = "isOpen" in match && !match.isOpen;
  const who = maybeStranger || isForMembers ? await knownFor(checks) : undefined;
  if (maybeStranger && who !== undefined && "refusal" in who) {
    return who.refusal.code === "system.busy"
      ? checks.failed(who.refusal)
      : { answer: ready, failure: undefined, isStranger: true };
  }
  if ("allowed" in match) {
    const { answer, failure } = checks.failed({ code: "request.wrong_method" });
    return { failure, answer: { ...answer, headers: { ...answer.headers, allow: match.allowed.join(", ") } } };
  }
  if (match.isOpen) {
    return forAnybody(checks, match);
  }
  return who === undefined || "refusal" in who
    ? checks.failed(who?.refusal ?? { code: "auth.required" })
    : inWorkspace(checks, match.begin(), who.who);
}

async function forAnybody<Asker>(
  checks: RouteChecks<Asker>,
  match: Extract<RouteMatch<Asker>, { readonly isOpen: boolean }>,
): Promise<Checked<Asker>> {
  const { request, headers, namedWorkspace, links } = checks;
  const foreign = match.isOpenChange ? checks.checkSiteOfAnybody(request) : undefined;
  if (foreign !== undefined) {
    return checks.failed(foreign);
  }
  return match.asksWho
    ? withVisitor(checks, match.begin())
    : { routed: { request, call: match.begin(), headers, namedWorkspace, links } };
}

type Known<Asker> = Exclude<Who<Asker>, { readonly kind: "nobody" }>;
type KnownOrRefused<Asker> = { readonly who: Known<Asker> } | { readonly refusal: Failure };

async function knownFor<Asker>({
  match,
  request,
  checkSite,
  whoIs,
}: RouteChecks<Asker>): Promise<KnownOrRefused<Asker> | undefined> {
  const isForMembers = "isOpen" in match && !match.isOpen;
  const foreign = isForMembers ? checkSite(request) : undefined;
  if (foreign !== undefined) {
    return { refusal: foreign };
  }
  const who = await whoIs();
  if (who.kind !== "nobody") {
    return { who };
  }
  const { code, message } = who;
  return { refusal: { code, ...(message !== undefined && { message }) } };
}

/** Whoever is no member of this company, for whatever reason, gets the page as everybody else. So does a program with a token. */
async function withVisitor<Asker>(checks: RouteChecks<Asker>, call: RouteCall<Asker>): Promise<Checked<Asker>> {
  const { request, headers, checkSite, whoIs, namedWorkspace, links } = checks;
  const nobody = { routed: { request, call, headers, namedWorkspace, links } };
  let isPassed = false;
  try {
    const who = checkSite(request) === undefined ? await whoIs() : undefined;
    const meant =
      who?.kind === "user"
        ? await checks.meantWorkspace(who, (user, workspaceId) => call.memberOf(user, workspaceId))
        : undefined;
    isPassed = true;
    return meant?.ok ? { routed: { ...nobody.routed, member: memberIn(meant) } } : nobody;
  } finally {
    if (!isPassed) {
      call.end("answered");
    }
  }
}

/** Without the proof: the code of a route does nothing that needs one, so it does not hear of it. */
const memberIn = <Asker>({
  ok: _,
  proven: __,
  ...member
}: Extract<MeantWorkspace<Asker>, { readonly ok: true }>): RouteMember<Asker> => member;

async function inWorkspace<Asker>(
  { request, headers, failed, meantWorkspace, whoIs, namedWorkspace, links }: RouteChecks<Asker>,
  call: RouteCall<Asker>,
  who: Known<Asker>,
): Promise<Checked<Asker>> {
  let isPassed = false;
  try {
    const meant = await meantWorkspace(who, (user, workspaceId) => call.memberOf(user, workspaceId));
    if (!meant.ok) {
      return failed({ code: meant.code });
    }
    isPassed = true;
    const askerNow: AskerNow<Asker> = async (memberOf) => {
      const again = await whoIs();
      if (again.kind === "nobody") {
        return { failure: { code: again.code } };
      }
      const now = await meantWorkspace(again, memberOf);
      return now.ok ? { member: memberIn(now) } : { failure: { code: now.code } };
    };
    return { routed: { request, call, member: { ...memberIn(meant), now: askerNow }, headers, namedWorkspace, links } };
  } finally {
    if (!isPassed) {
      call.end("answered");
    }
  }
}
