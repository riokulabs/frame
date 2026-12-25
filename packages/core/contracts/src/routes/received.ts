// What a server hands to a route of the headers and the body of a request.
import type { Failure } from "../edge.ts";

export interface ReceivedRequest {
  /** By its name in small letters. */
  header(name: string): string | undefined;
  /** The body as it came, and never more of it than is allowed. */
  bytes(): Promise<{ readonly value: Uint8Array } | { readonly failure: Failure }>;
  hasBody(): Promise<boolean>;
  /** The same body as JSON. */
  json(): Promise<{ readonly value: unknown } | { readonly failure: Failure }>;
}
