// The checks before an edge gets a request, in their order (RFC 36 rule 12). The first that does not pass gives the answer.
import type { Failure } from "@unpublished/contracts";
import {
  asksWhetherReady,
  headersOfAll,
  type LinkBase,
  type Links,
  type OwnAnswer,
  problemOf,
  readyAnswer,
  type WhyRefused,
  withReason,
} from "../answer/answer.ts";
import { type RawRequest, type ReadRequest, readRequest } from "../request/request.ts";
import type { Link, Visitor } from "../try-out/try-out.ts";
import type { Sites } from "./cross-site.ts";
import { type Answered, checkForRoute, type FindRoute, type PassedToRoute } from "./route-checks.ts";
import { type SignInAddresses, signInAddress } from "./sign-in-address.ts";
import { type WhoAsks, whoIs } from "./who.ts";
import { type FindMeantWorkspace, type NamedWorkspace, splitWorkspace } from "./workspace.ts";

export interface EdgeAddresses {
  readonly key: string;
  /** Such as `/api/ping`. None begins with another one (rule 24). */
  readonly answers: readonly string[];
}
export interface FirstChecks<Asker, Edge extends EdgeAddresses> {
  readonly edges: readonly Edge[];
  /** The routes that the code of the app brings. An edge at the same address comes first. */
  readonly findRoute?: FindRoute<Asker>;
  /** Whether the app has replaced or closed this address of an edge. Then no edge hears of the request. */
  readonly isTaken?: (method: string, path: readonly string[]) => boolean;
  readonly workspaces: "one" | "many";
  readonly signInCookies: readonly string[];
  readonly signIn?: SignInAddresses;
  readonly sites: Sites;
  readonly whoAsks: WhoAsks<Asker>;
  readonly whyRefused?: WhyRefused;
  readonly meantWorkspace: FindMeantWorkspace<Asker>;
  readonly namedWorkspace: (request: ReadRequest, id?: string) => Promise<NamedWorkspace>;
  readonly linksFor: (request: ReadRequest) => Links;
  readonly namesIn: (request: ReadRequest) => readonly (string | undefined)[];
  /** In development alone. */
  readonly tryOut?: {
    readonly visitorOf: (request: ReadRequest) => Visitor;
    readonly link: Pick<Link, "answer">;
    /** For `/`, unless an edge has it (RFC 31 rule 14). */
    readonly startPage: OwnAnswer;
  };
}
/** A request that passed every check. */
export interface Passed<Asker, Edge extends EdgeAddresses = EdgeAddresses> {
  readonly edge: Edge;
  readonly request: ReadRequest;
  /** What stands behind the address of the edge. */
  readonly path: readonly string[];
  /** What its links begin with. */
  readonly base: LinkBase;
  readonly workspaceId: string;
  readonly asker: Asker;
  /** Whoever asks has just signed in. Only the actions of the framework hear of it, and no edge. */
  readonly proven?: true | undefined;
  /** For the answer: what a page of another address needs to read it. */
  readonly headers: Readonly<Record<string, string>>;
}
/** A request for one of the addresses that sign in, or say who is signed in. No edge and no route hears of it. */
export interface SigningIn extends Pick<Passed<unknown>, "request" | "headers"> {
  readonly address: string;
}
export type Checked<Asker, Edge extends EdgeAddresses = EdgeAddresses> =
  | { readonly passed: Passed<Asker, Edge> }
  | { readonly passed?: undefined; readonly routed: PassedToRoute<Asker> }
  | { readonly passed?: undefined; readonly routed?: undefined; readonly signingIn: SigningIn }
  | ({
      readonly passed?: undefined;
      readonly routed?: undefined;
      readonly signingIn?: undefined;
    } & Answered);

/** What the server knows of this moment. */
export interface Moment {
  /** The number of the request. */
  readonly number: string;
  /** What `/.ready` says. */
  readonly isReady: boolean;
  /** Requests are answered. While the app stops, that is so and it is not ready. */
  readonly isRunning: boolean;
  /** Hears who is signed in, also if they may not ask here. */
  readonly heardOf?: (user: string) => void;
  /** Hears the name of the route that the address belongs to. */
  readonly foundRoute?: (name: string | undefined) => void;
}

export function makeFirstChecks<Asker, Edge extends EdgeAddresses>(options: FirstChecks<Asker, Edge>) {
  const { workspaces, signInCookies, sites, whoAsks, meantWorkspace } = options;
  const anyEdgeAt = edgeFinder(options.edges);
  const edgeAt = (method: string, path: readonly string[]) =>
    options.isTaken?.(method, path) ? undefined : anyEdgeAt(path);
  const early = earlyChecks(options);
  const whoIsIt = async (request: ReadRequest, { heardOf }: Moment) => {
    const who = await whoIs(request, signInCookies, whoAsks, options.namesIn(request));
    if (who.kind === "user") {
      heardOf?.(who.user);
    }
    return who;
  };

  return async (raw: RawRequest, moment: Moment): Promise<Checked<Asker, Edge>> => {
    const begun = early(raw, moment);
    if (begun.answer !== undefined) {
      return begun;
    }
    const { request, maybeStranger } = begun;
    const headers = sites.headersFor(request);
    const failed = (failure: Failure) => ({
      answer: withHeaders(problemOf(withReason(failure, options.whyRefused), { request: moment.number }), headers),
      failure: failure.code,
    });

    const { name: workspace, rest } = splitWorkspace(request.path, workspaces);
    const address = signInAddress(request.path, workspaces, options.signIn);
    if (address !== undefined) {
      if (maybeStranger) {
        return { answer: readyAnswer(moment.isReady), failure: undefined, isStranger: true }; // Also with a sign-in (RFC 45 rule 22).
      }
      const { code, message } = (address === options.signIn?.me ? sites.check : sites.checkAnybody)(request) ?? {};
      return code === undefined
        ? { signingIn: { address, request, headers } }
        : failed({ code, ...(message && { message }) });
    }

    const found = edgeAt(request.method, rest);
    const match = found === undefined ? options.findRoute?.(request.method, rest) : undefined;
    if (match !== undefined) {
      moment.foundRoute?.(match.name);
      return checkForRoute({
        match,
        request,
        maybeStranger,
        ready: readyAnswer(moment.isReady),
        headers,
        failed,
        checkSite: sites.check,
        checkSiteOfAnybody: sites.checkAnybody,
        whoIs: () => whoIsIt(request, moment),
        meantWorkspace: (who, memberOf) => meantWorkspace(request, who, memberOf),
        links: options.linksFor(request),
        namedWorkspace: (id) => options.namedWorkspace(request, id),
      });
    }
    const isAtStart = request.method === "GET" && request.path.length === 0;
    if (options.tryOut !== undefined && found === undefined && isAtStart && !maybeStranger) {
      return { answer: withHeaders(options.tryOut.startPage, headers), failure: undefined };
    }
    const refusal: Failure | undefined =
      found === undefined ? { code: "request.unknown_address" } : sites.check(request);
    if (refusal !== undefined && !maybeStranger) {
      return failed(refusal);
    }
    // One with a token beside the cookie is known to nobody (rule 20).
    const who = refusal?.code === "auth.required" ? refusal : await whoIsIt(request, moment);
    if (!("kind" in who) || who.kind === "nobody") {
      const { code, message } = who;
      return maybeStranger && code !== "system.busy"
        ? { answer: readyAnswer(moment.isReady), failure: undefined, isStranger: true }
        : failed({ code, ...(message && { message }) });
    }
    if (found === undefined || refusal !== undefined) {
      return failed(refusal ?? { code: "request.unknown_address" });
    }
    const meant = await meantWorkspace(request, who);
    if (!meant.ok) {
      return failed({ code: meant.code });
    }
    const { workspaceId, asker, proven } = meant;
    const { edge, parts, path } = found;
    const base = { edge: parts, ...(workspace === undefined ? {} : { workspace }) };
    return { passed: { edge, path, base, request, workspaceId, asker, proven, headers } };
  };
}

type Begun =
  | Answered
  | {
      readonly answer?: undefined;
      readonly request: ReadRequest;
      /** In development: without the cookie of the link. Unless the app knows the sign-in, it hears nothing else. */
      readonly maybeStranger: boolean;
    };

/** Steps 1 to 3, and whether the app runs at all (rule 3). */
function earlyChecks({ sites, tryOut }: Pick<FirstChecks<unknown, EdgeAddresses>, "sites" | "tryOut">) {
  return (raw: RawRequest, { number, isReady, isRunning }: Moment): Begun => {
    const ready = { answer: readyAnswer(isReady), failure: undefined };
    if (asksWhetherReady(raw)) {
      return ready;
    }
    const toStranger = { ...ready, isStranger: true } as const;
    const read = readRequest(raw);
    if (!read.ok) {
      const failure = { code: read.code, message: `This request cannot be read. Look at: ${read.where}.` };
      return { answer: problemOf(failure, { request: number }), failure: failure.code };
    }
    const { request } = read;
    const visitor = tryOut?.visitorOf(request) ?? "known";
    if (visitor === "stranger") {
      return toStranger;
    }
    const preflight = sites.preflight(request);
    if (preflight !== undefined) {
      return { answer: withHeaders(preflight, headersOfAll), failure: undefined };
    }
    if (visitor === "foreign_page") {
      return toStranger;
    }
    if (visitor === "opens" && tryOut !== undefined) {
      return { answer: withHeaders(tryOut.link.answer(), headersOfAll), failure: undefined };
    }
    const maybeStranger = visitor === "without_cookie";
    if (maybeStranger && !isRunning) {
      return toStranger;
    }
    const busy = { code: "system.busy" };
    return isRunning
      ? { request, maybeStranger }
      : { answer: problemOf(busy, { request: number }), failure: busy.code };
  };
}

const withHeaders = (answer: OwnAnswer, headers: OwnAnswer["headers"]): OwnAnswer => ({
  ...answer,
  headers: { ...answer.headers, ...headers },
});

/** Whole parts are compared: `/api/pinger` is not below `/api/ping`. And nothing is below `/`. */
export function edgeFinder<Edge extends EdgeAddresses>(edges: readonly Edge[]) {
  const all = edges.flatMap((edge) =>
    edge.answers.map((address) => ({ edge, parts: address.split("/").slice(1).filter(Boolean) })),
  );
  return (path: readonly string[]) => {
    const found = all.find(({ parts }) =>
      parts.length === 0 ? path.length === 0 : parts.every((part, index) => path[index] === part),
    );
    return found && { ...found, path: path.slice(found.parts.length) };
  };
}
