// Signs a message as its sender would. Only the kit for tests does that: a running app receives messages, and sends none.
import { type KnownScheme, signatureOf } from "./check-signature.ts";

export interface MessageToSign {
  readonly body: Uint8Array;
  /** In milliseconds. */
  readonly now: number;
  /** For a scheme that needs one, if the headers have none. */
  readonly newId: () => string;
  /** What the test has written itself. Its ID and its time count. */
  readonly headers: Headers;
}

/** The headers of the message, with those that were there. */
export function signedHeaders(scheme: KnownScheme, key: Uint8Array, message: MessageToSign): Headers {
  const { body, now, newId, headers } = message;
  // Where the scheme has its time and its ID is seen from what it writes for these two.
  const places = Object.entries(scheme.write({ signature: "", time: "time", id: "id" }));
  const given = (value: string) => {
    const [name] = places.find(([, written]) => written === value) ?? [];
    return name === undefined ? undefined : (headers.get(name) ?? undefined);
  };
  const time = given("time") ?? String(Math.floor(now / 1_000));
  const id = given("id") ?? newId();
  const signature = signatureOf(scheme, key, { time, id }, body).toString(scheme.encoding);
  const all = new Headers(headers);
  for (const [name, value] of Object.entries(scheme.write({ signature, time, id }))) {
    all.set(name, value);
  }
  return all;
}
