// The description of the app (RFC 37 rules 27 to 34). So far, what its inputs and answers look like.
import type { Described, Description } from "@unpublished/sdk";
import { addressesOf, isAnswered, type Leads } from "../address.ts";

export { inputSchema, outputSchema, recordSchema, type Schema } from "./schemas.ts";

function offeredBy(leads: Leads): { readonly offers?: string } {
  if (leads.to === "document") {
    return {};
  }
  return { offers: leads.to === "action" ? leads.action.name : `${leads.collection.name}.read` };
}

/** The documents are not built yet. */
export function describe(about: Described): Description {
  const result = addressesOf(about);
  if (!result.ok) {
    return result;
  }
  const { all, offers } = result.addresses;
  const routes = all
    .filter(isAnswered)
    .map(({ method, route, leads }) => ({ address: `${method} ${route}`, ...offeredBy(leads) }));
  return { ok: true, offers, documents: {}, routes };
}
