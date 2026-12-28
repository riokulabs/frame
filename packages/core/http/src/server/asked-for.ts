// What a request asked for, for the line that the developer sees. It is looked up when the request is over and apart from all
// checks, so it can change no answer. Nothing that somebody typed is in it, only names that were known before.
import { METHODS } from "node:http";
import { asksWhetherReady } from "../answer/answer.ts";
import { edgeFinder, signInAddress, splitWorkspace } from "../checks/checks.ts";
import { type RawRequest, readAddress } from "../request/request.ts";
import type { Edge } from "./call-edge.ts";
import type { OwnAddresses } from "./own-address.ts";
import type { RunningRequest } from "./running-requests.ts";

export interface AskedFor {
  readonly kind: "route" | "action" | "record" | "list" | "plugin" | "framework" | "no_address";
  /** Of the route, the action, the collection or the plugin, or the word for an address of the framework. */
  readonly name?: string;
}
export interface EndedRequest extends AskedFor {
  /** Nothing for a method that Node.js does not know. */
  readonly method?: string;
  /** Nothing if nothing was sent. */
  readonly status?: number;
  /** The connection was closed before the whole answer was sent, or the app gave no answer in time. */
  readonly isBrokenOff: boolean;
  /** In development, whoever asked did not use the link, and heard only whether the app is ready. */
  readonly isStranger: boolean;
  readonly user?: string;
  /** The member or token, as the app has given it. */
  readonly asker?: unknown;
}

const knownMethods: ReadonlySet<string> = new Set(METHODS);
const wordOf = (name: string) => name.replaceAll("-", "_");
const wordsOfSignIn: Readonly<Record<string, string>> = { link: "sign_up_link", me: "who_is_signed_in" };

/** A browser asks first whether a page of another website may send its request. */
const isBrowserCheck = ({ method, rawHeaders }: RawRequest): boolean =>
  method === "OPTIONS" &&
  rawHeaders.some((name, index) => index % 2 === 0 && name.toLowerCase() === "access-control-request-method");

/** Nothing for the question whether the app is ready: whoever watches it asks that all the time. */
export function makeAskedFor({ edges, findRoute, isTaken, workspaces, signIn, hasLink }: OwnAddresses<Edge>) {
  const edgeAt = edgeFinder(edges);
  const ofFramework = (path: readonly string[]): string | undefined => {
    const [first] = path;
    if (first === undefined) {
      return "start_page";
    }
    if (first === ".try" && hasLink) {
      return "link";
    }
    const address = signInAddress(path, workspaces, signIn);
    return address && (wordsOfSignIn[address] ?? wordOf(address));
  };
  const askedFor = (request: RawRequest, { asked }: RunningRequest): AskedFor => {
    const address = readAddress(request.url.split("?", 1)[0] ?? "");
    if (!address.ok) {
      return { kind: "no_address" };
    }
    if (isBrowserCheck(request)) {
      return { kind: "framework", name: "browser_check" }; // No plugin hears of it, so it counts before their addresses.
    }
    const { rest } = splitWorkspace(address.path, workspaces);
    const route = findRoute?.(request.method, rest);
    if (route?.name !== undefined) {
      return { kind: "route", name: route.name };
    }
    const edge = isTaken?.(request.method, rest) ? undefined : edgeAt(rest)?.edge;
    const word = edge === undefined ? ofFramework(address.path) : undefined;
    return (
      asked ??
      (edge && { kind: "plugin", name: edge.key }) ??
      (word === undefined ? { kind: "no_address" } : { kind: "framework", name: word })
    );
  };
  return (running: RunningRequest): EndedRequest | undefined => {
    const { exchange, isBrokenOff, isStranger, user, asker, route } = running;
    const { method, status } = exchange;
    if (asksWhetherReady(exchange)) {
      return undefined;
    }
    return {
      ...(route === undefined ? askedFor(exchange, running) : { kind: "route" as const, name: route }),
      ...(knownMethods.has(method) && { method }),
      ...(status !== undefined && { status }),
      isBrokenOff: isBrokenOff || exchange.hasLeft,
      isStranger,
      ...(user !== undefined && { user }),
      ...(asker !== undefined && { asker }),
    };
  };
}
