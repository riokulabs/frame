// What every provider of a capability has to do, by the name of each promise (RFC 12).
import type { Capabilities, CapabilityName, Client } from "./capabilities.ts";

/** A promise is broken when it throws or is rejected. */
export type Promises<N extends CapabilityName> = Record<string, (service: Client<Capabilities[N]>) => Promise<void>>;
