// What a page gets that listens, letter by letter (RFC 68 rules 7 to 13). It never has a value of a record.
import type { HeardChange } from "@unpublished/data";

/** `no-store`: it is for this listener alone. The last one keeps a proxy such as nginx from collecting the messages. */
export const streamHeaders = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-store",
  "x-accel-buffering": "no",
} as const;

const message = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** So browsers come back spread over some seconds, however their streams have ended. */
export const beginning = (random: () => number) => `retry: ${1000 + Math.floor(random() * 4001)}\n\n`;
/** The page reads again all that it shows. `tellsGone`: from now on, it also hears which of these are gone. */
export const readAgain = (tellsGone: boolean) => message("ready", { gone: tellsGone });
export const changed = ({ id, version }: HeardChange) => message("change", { id, version });
/** The listener can find it no longer. It does not say why. */
export const gone = (id: string) => message("gone", { id });
/** So a proxy does not take the connection for a dead one. */
export const signOfLife = ":\n\n";
