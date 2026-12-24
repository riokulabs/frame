// The addresses and networks that a setting can name, such as those of `core.proxies` (RFC 47 rules 5 and 7).
import { BlockList, isIPv4, isIPv6 } from "node:net";

export interface Network {
  /** As `plainAddress` gives it. */
  readonly address: string;
  /** How many bits all addresses of it have in common. For a single address, all of them. */
  readonly bits: number;
  readonly family: "ipv4" | "ipv6";
}

/** The largest network that may be named. With a larger one, almost everybody would be in it. */
const fewestBits = { ipv4: 8, ipv6: 7 };
const mostBits = { ipv4: 32, ipv6: 128 };
/** Behind these bits of an address of IPv6, an address of IPv4 can stand. */
const [mapped, mappedBits] = ["::ffff:0:0", 96];

/**
 * An address in the one way in which it is compared, or undefined if the text is none. One of IPv4 in the form of IPv6
 * is that of IPv4, however it is written. One with a zone, such as `fe80::1%eth0`, is none.
 */
export function plainAddress(text: string): string | undefined {
  if (isIPv4(text)) {
    return text;
  }
  if (!isIPv6(text) || text.includes("%")) {
    return undefined;
  }
  const short = new URL(`http://[${text}]`).hostname.slice(1, -1);
  const [, high, low] = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(short) ?? [];
  if (high === undefined || low === undefined) {
    return short;
  }
  return [high, low]
    .map((part) => Number.parseInt(part, 16))
    .flatMap((part) => [part >> 8, part & 0xff])
    .join(".");
}

/** Whether every address of IPv4 is in it, in the form of IPv6. */
function holdsIPv4(address: string, bits: number): boolean {
  const list = new BlockList();
  list.addSubnet(address, bits, "ipv6");
  return bits <= mappedBits && list.check(mapped, "ipv6");
}

/** Reads an address, or a network such as `10.0.0.0/8`. Undefined for anything else, and for a network that is too large. */
export function readNetwork(text: string): Network | undefined {
  const [, written = "", size] = /^([^/]+)(?:\/(0|[1-9]\d{0,2}))?$/.exec(text) ?? [];
  const address = plainAddress(written);
  if (address === undefined) {
    return undefined;
  }
  const given = isIPv6(written) ? "ipv6" : "ipv4";
  const family = isIPv6(address) ? "ipv6" : "ipv4";
  const whole = size === undefined ? mostBits[given] : Number(size);
  if (whole > mostBits[given] || (given === "ipv6" && holdsIPv4(written, whole))) {
    return undefined;
  }
  const bits = given === family ? whole : whole - mappedBits;
  return bits < fewestBits[family] ? undefined : { address, bits, family };
}
