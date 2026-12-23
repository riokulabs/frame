// How a request is answered (RFC 36 rules 33 to 36).
export { headersOfAll, type OwnAnswer, problemOf } from "./problem.ts";
export { asksWhetherReady, readyAnswer } from "./ready.ts";
export { type CodeStatus, statusOf } from "./status.ts";
