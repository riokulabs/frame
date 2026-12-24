// Which addresses are not on the public internet (RFC 48 rule 19).
import { BlockList, isIPv4, isIPv6 } from "node:net";

const networks4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
  ["168.63.129.16", 32], // Here one cloud answers its own machines.
] as const;
const networks6 = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const;

const listOf = (networks: readonly (readonly [string, number])[], family: "ipv4" | "ipv6"): BlockList => {
  const list = new BlockList();
  for (const [network, length] of networks) {
    list.addSubnet(network, length, family);
  }
  return list;
};
const inside4 = listOf(networks4, "ipv4");
const inside6 = listOf(networks6, "ipv6");
const public6 = listOf([["2000::", 3]], "ipv6");
/** In these, the last 32 bits are an address of IPv4. */
const holding4 = listOf(
  [
    ["::ffff:0:0", 96],
    ["64:ff9b::", 96],
  ],
  "ipv6",
);

/** The address of IPv4 at the end of one of IPv6. */
function lastPart(address: string): string {
  // `URL` writes each address in one form, in hexadecimal, with `::` for the zeros.
  const [, end = ""] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const [low = 0, high = 0] = end
    .split(":")
    .reverse()
    .map((part) => Number.parseInt(part, 16));
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/** Also true for a text that is no address: nobody knows where that leads. */
export function isInside(address: string): boolean {
  if (isIPv4(address)) {
    return inside4.check(address, "ipv4");
  }
  // One with a zone, such as `fe80::1%eth0`, means only this computer.
  if (!isIPv6(address) || address.includes("%")) {
    return true;
  }
  if (holding4.check(address, "ipv6")) {
    return inside4.check(lastPart(address), "ipv4");
  }
  return !public6.check(address, "ipv6") || inside6.check(address, "ipv6");
}
