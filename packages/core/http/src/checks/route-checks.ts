// The checks before a route of the app gets a request. They are those before an edge, and an open route needs fewer.
import type { EdgeRequest, Failure } from "@unpublished/contracts";
import type { OwnAnswer } from "../answer/answer.ts";
import type { ReadRequest } from "../request/request.ts";
import type { SiteRefusal } from "./cross-site.ts";
import type { Who } from "./who.ts";
import type { MeantWorkspace } from "./workspace.ts";

/** Who calls a route for members, and in which workspace. */
export interface RouteMember<Asker> {
  readonly workspaceId: string;
  readonly asker: Asker;
}
/** What came behind the address. */
export interface RouteRequest extends Pick<EdgeRequest, "query"> {
  hasBody(): Promise<boolean>;
  json(): Promise<{ readonly value: unknown } | { readonly failure: Failure }>;
}
export type RouteOutcome =
  | {
      readonly status: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly body?: string;
      readonly failure?: undefined;
    }
  | { readonly failure: Failure };

/** One request for a route. All that it asks of the database goes through this object. */
export interface RouteCall<Asker> {
  /** As that of the server, for this request. */
  memberOf(user: string, workspaceId: string): Promise<Asker | undefined>;
  /** Without `member` for an open route, also if somebody is signed in. */
  answer(request: RouteRequest, member?: RouteMember<Asker>): Promise<RouteOutcome>;
  /** Nothing can be asked through it any more. Only the first call counts: `left` if nobody waits for the answer. */
  end(how: "answered" | "left"): void;
}
export type RouteMatch<Asker> =
  { readonly isOpen: boolean; begin(): RouteCall<Asker> } | { readonly allowed: readonly string[] };
/** Finds the route for a method and the parts of an address. Nothing if there is nothing at this address. */
export type FindRoute<Asker> = (method: string, path: readonly string[]) => RouteMatch<Asker> | undefined;

export interface PassedToRoute<Asker> {
  readonly request: ReadRequest;
  readonly call: RouteCall<Asker>;
  readonly member?: RouteMember<Asker>;
  readonly headers: Readonly<Record<string, string>>;
}

export interface RouteChecks<Asker> {
  readonly match: RouteMatch<Asker>;
  readonly request: ReadRequest;
  /** In development, without the cookie of the link: unless the app knows the sign-in, they hear only `ready`. */
  readonly maybeStranger: boolean;
  readonly ready: OwnAnswer;
  readonly headers: Readonly<Record<string, string>>;
  readonly failed: (failure: Failure) => { readonly answer: OwnAnswer };
  readonly checkSite: (request: ReadRequest) => SiteRefusal | undefined;
  readonly whoIs: () => Promise<Who<Asker>>;
  readonly meantWorkspace: (
    who: Exclude<Who<Asker>, { readonly kind: "nobody" }>,
    memberOf: RouteCall<Asker>["memberOf"],
  ) => Promise<MeantWorkspace<Asker>>;
}

/** `routed`, or the answer that the request gets in its place. */
export async function checkForRoute<Asker>(
  checks: RouteChecks<Asker>,
): Promise<{ readonly routed: PassedToRoute<Asker> } | { readonly answer: OwnAnswer }> {
  const { match, request, maybeStranger, ready, headers } = checks;
  const isOpen = "isOpen" in match && match.isOpen;
  // A stranger who is told of a sign-in or of a method would learn that there is an app.
  const isForMembers = "isOpen" in match && !match.isOpen;
  const who = maybeStranger || isForMembers ? await knownFor(checks) : undefined;
  if (maybeStranger && who !== undefined && "refusal" in who) {
    return who.refusal.code === "system.busy" ? checks.failed(who.refusal) : { answer: ready };
  }
  if ("allowed" in match) {
    const { answer } = checks.failed({ code: "request.wrong_method" });
    return { answer: { ...answer, headers: { ...answer.headers, allow: match.allowed.join(", ") } } };
  }
  if (isOpen) {
    return { routed: { request, call: match.begin(), headers } };
  }
  return who === undefined || "refusal" in who
    ? checks.failed(who?.refusal ?? { code: "auth.required" })
    : inWorkspace(checks, match.begin(), who.who);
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

async function inWorkspace<Asker>(
  { request, headers, failed, meantWorkspace }: RouteChecks<Asker>,
  call: RouteCall<Asker>,
  who: Known<Asker>,
): Promise<{ readonly routed: PassedToRoute<Asker> } | { readonly answer: OwnAnswer }> {
  let isPassed = false;
  try {
    const meant = await meantWorkspace(who, (user, workspaceId) => call.memberOf(user, workspaceId));
    if (!meant.ok) {
      return failed({ code: meant.code });
    }
    const { workspaceId, asker } = meant;
    isPassed = true;
    return { routed: { request, call, member: { workspaceId, asker }, headers } };
  } finally {
    if (!isPassed) {
      call.end("answered");
    }
  }
}
