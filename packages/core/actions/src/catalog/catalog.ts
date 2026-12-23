// The catalog of actions: what each one accepts, returns and does (RFC 14).
import type { Actions } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { actionsFromSchema } from "./from-schema.ts";

/** So far it holds only the actions that follow from the model. */
export function makeCatalog(model: Model): { readonly ok: true; readonly actions: Pick<Actions, "catalog"> } {
  const catalog = actionsFromSchema(model).sort((a, b) => (a.name < b.name ? -1 : 1));
  return { ok: true, actions: freeze({ catalog }) };
}

/** At every depth. */
function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) {
      freeze(part);
    }
    Object.freeze(value);
  }
  return value;
}
