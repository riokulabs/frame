// From which address a request comes, also behind a proxy (RFC 47 rules 5 to 7). It is for counting tries, and for the
// record of who was in the data. No edge, action, plugin or entry of the log gets it (rule 8).
import { BlockList, isIPv4, isIPv6 } from "node:net";
import { plainAddress, readNetwork } from "@unpublished/kernel";
import { withoutSpaces } from "./spaces.ts";

/** `core.proxies`, to look addresses up in. */
export function proxiesOf(setting: readonly string[]): BlockList {
  const proxies = new BlockList();
  for (const entry of setting) {
    const network = readNetwork(entry);
    if (network === undefined) {
      throw new TypeError("An entry of core.proxies is no address and no network."); // The settings were checked before.
    }
    proxies.addSubnet(network.address, network.bits, network.family);
  }
  return proxies;
}

/** The address at the other end of a connection. One of this network can have a zone, such as `fe80::1%eth0`. */
export const atOtherEnd = (connection: string) => plainAddress(connection.replace(/%.*$/su, ""));

const isIn = (proxies: BlockList, address: string) => proxies.check(address, isIPv6(address) ? "ipv6" : "ipv4");

export function isProxy(connection: string, proxies: BlockList): boolean {
  const address = atOtherEnd(connection);
  return address !== undefined && isIn(proxies, address);
}

/** Without its port, and without the brackets of IPv6. Undefined if it is no address. */
function addressIn(entry: string): string | undefined {
  const text = withoutSpaces(entry);
  const [, inBrackets] = /^\[([^\]]*)\](?::\d{1,5})?$/u.exec(text) ?? [];
  if (inBrackets !== undefined) {
    return isIPv6(inBrackets) ? plainAddress(inBrackets) : undefined;
  }
  const [, beforePort = ""] = /^([^:]*):\d{1,5}$/u.exec(text) ?? [];
  return plainAddress(isIPv4(beforePort) ? beforePort : text);
}

/**
 * The address at the other end, or what the proxies say of it: from right to left, until one is no proxy. What stands
 * further left can be made up. `forwarded` is the header as Node.js joins its lines.
 */
export function senderOf(connection: string, forwarded: string | undefined, proxies: BlockList): string {
  let sender = atOtherEnd(connection);
  if (sender === undefined) {
    return connection;
  }
  const entries = forwarded?.split(",") ?? [];
  while (entries.length > 0 && isIn(proxies, sender)) {
    const before = addressIn(entries.pop() ?? "");
    if (before === undefined) {
      break;
    }
    sender = before;
  }
  return sender;
}
