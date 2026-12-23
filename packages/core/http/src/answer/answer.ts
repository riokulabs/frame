// How a request is answered (RFC 36 rules 33 to 36), and the links of an edge.
export { type LinkBase, makeLinkTo } from "./link-to.ts";
export { headersOfAll, problemOf } from "./problem.ts";
export { type CodeStatus, statusOf } from "./status.ts";
