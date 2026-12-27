// The answer that everybody gets, also a stranger: whether the server is ready, and nothing else (RFC 36 rule 5, RFC 30 rule 43).
import { headersOfAll, type OwnAnswer } from "./problem.ts";

export const readyAnswer = (isReady: boolean): OwnAnswer => ({
  status: isReady ? 200 : 503,
  headers: { ...headersOfAll, "content-type": "text/plain; charset=utf-8" },
  body: isReady ? "ready" : "not ready",
});

export const asksWhetherReady = ({ method, url }: { readonly method: string; readonly url: string }): boolean =>
  (method === "GET" || method === "HEAD") && (url === "/.ready" || url.startsWith("/.ready?"));
