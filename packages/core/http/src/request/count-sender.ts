// Who counts as the sender of a request, and what the log hears if nobody can know it.
import type { BlockList } from "node:net";
import type { BodySource } from "./body.ts";
import { atOtherEnd, isProxy, senderOf } from "./sender.ts";

/** What this needs of a request. `address` is undefined if a program handed in the request without a usable one. */
export interface AddressedRequest {
  readonly address: string | undefined;
  readonly incoming: Pick<BodySource, "headers">;
}
export interface SenderOptions {
  readonly proxies: BlockList;
  readonly inDevelopment: boolean;
  /** Each event comes once. */
  readonly report: (entry: { readonly event: "server.unknown_proxy" | "server.sender_unknown" }) => void;
}

/** One address of IPv4 or IPv6, and nothing beside it. Everything else counts as none. */
export const usableAddress = (address: unknown): string | undefined =>
  typeof address === "string" ? atOtherEnd(address) : undefined;

const forwardedIn = ({ incoming }: AddressedRequest) => incoming.headers["x-forwarded-for"]?.toString();

export function makeCountedSender({ proxies, inDevelopment, report }: SenderOptions) {
  let isSaid = false;
  /** Throws if it is unknown. Otherwise the whole world would share one count, or nobody would be counted. */
  return (request: AddressedRequest): string => {
    if (request.address !== undefined) {
      return senderOf(request.address, forwardedIn(request), proxies);
    }
    if (inDevelopment) {
      return "127.0.0.1"; // Only this computer can ask.
    }
    if (!isSaid) {
      isSaid = true;
      report({ event: "server.sender_unknown" });
    }
    throw Object.assign(new Error("The address of the sender is unknown."), { code: "server.sender_unknown" });
  };
}

/**
 * Says once that a proxy is there which nobody named. Until somebody does, everybody behind it has one address, and a
 * stranger with many wrong passwords would lock out all.
 */
export function watchProxies({ proxies, report }: Omit<SenderOptions, "inDevelopment">) {
  let isSaid = false;
  return (request: AddressedRequest): void => {
    const forwarded = forwardedIn(request);
    if (isSaid || forwarded === undefined || !request.address) {
      return;
    }
    // A program that hands in requests may have read the header already. Then its address is one of those that stand there.
    if (!(isProxy(request.address, proxies) || forwarded.includes(request.address))) {
      isSaid = true;
      report({ event: "server.unknown_proxy" });
    }
  };
}
