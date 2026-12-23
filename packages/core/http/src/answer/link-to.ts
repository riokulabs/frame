// The links that an edge gives to its own addresses (RFC 36, `linkTo`).
import { readRequest } from "../request/request.ts";

export interface LinkBase {
  /** The address of the edge, such as `["api"]`. */
  readonly edge: readonly string[];
  /** The name behind `/w/`, only if the request had it there. */
  readonly workspace?: string;
}

export function makeLinkTo({ edge, workspace }: LinkBase): (parts: readonly string[], query?: string) => string {
  const before = workspace === undefined ? edge : ["w", workspace, ...edge];
  return (parts, query = "") => {
    const path = [...before, ...parts].map((part) => `/${encodeURIComponent(part)}`).join("");
    const link = query === "" ? path : `${path}?${query}`;
    // Read as it will be when somebody follows it. A `#` would end it, and no request would have the rest.
    const read = readRequest({ method: "GET", url: link, rawHeaders: [] });
    if (!read.ok || query.includes("#")) {
      throw new TypeError(`No request can have this link: ${read.ok ? "a # behind the ?" : read.where}.`);
    }
    return link;
  };
}
