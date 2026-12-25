// `refuse`, with which code says no in a sentence of its own.
const longest = 200;

/** A hook, an action, a route or a rule around it that ends with this error has refused. Its message is for the caller. */
export class RefusedByCode extends Error {}

/**
 * Ends an action, a before hook or a route, and saves nothing. The caller gets the message as it is, a text of 1 to 200
 * characters, so it must not hold what they may not know. It throws, so code that catches it goes on.
 */
export function refuse(message: string): never {
  const length = typeof message === "string" ? [...message].length : 0;
  if (length === 0 || length > longest) {
    throw new TypeError(`refuse needs a text of 1 to ${longest} characters.`);
  }
  throw new RefusedByCode(message);
}
