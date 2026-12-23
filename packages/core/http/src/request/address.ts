// Reads the address of a request in one way only (RFC 36 rules 7 and 27).

export interface Address {
  /** Its parts, each decoded. `/` alone has none. */
  readonly path: readonly string[];
  /** What stands behind the `?`, in its order. */
  readonly query: readonly (readonly [name: string, value: string])[];
}
/** `where` names the place, and never what stands there. */
export type AddressRead = ({ readonly ok: true } & Address) | { readonly ok: false; readonly where: string };

export function readAddress(address: string): AddressRead {
  if (!address.startsWith("/")) {
    return { ok: false, where: "address" };
  }
  const end = address.indexOf("?");
  const [before, behind] = end === -1 ? [address, ""] : [address.slice(0, end), address.slice(end + 1)];
  const path: string[] = [];
  for (const [index, text] of (before === "/" ? [] : before.slice(1).split("/")).entries()) {
    const part = decoded(text);
    if (part === undefined || ["", ".", ".."].includes(part) || /[/\\\p{Cc}]/u.test(part)) {
      return { ok: false, where: `address, part ${index + 1}` };
    }
    path.push(part);
  }
  const query: [string, string][] = [];
  for (const pair of behind.split("&").filter((text) => text !== "")) {
    const [name = "", ...rest] = pair.replaceAll("+", "%20").split("=");
    const [first, second] = [decoded(name), decoded(rest.join("="))];
    if (first === undefined || second === undefined) {
      return { ok: false, where: "address, behind the ?" };
    }
    query.push([first, second]);
  }
  return { ok: true, path, query };
}

/** Once, or nothing if it cannot be. A letter outside of ASCII is written with `%`: here, its bytes would be taken for others. */
function decoded(text: string): string | undefined {
  if (!/^[!-~]*$/u.test(text)) {
    return undefined;
  }
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}
