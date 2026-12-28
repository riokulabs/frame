// Conditions as SQL (RFC 21). This is what the rest of the package uses.
import type { Params, Plain } from "@unpublished/conditions";
import { stored } from "../transaction/transaction.ts";
import { type ConditionAt, type ParamSlots, whereOf } from "./where-of.ts";

export { type ConditionAt, type ParamSlots, type StoredValue, whereOf } from "./where-of.ts";

/** `whereOf` for a statement of a session, which writes each value for its server. */
export const conditionOn = (at: ConditionAt, plain: Plain, params?: Params | ParamSlots) =>
  whereOf(at, plain, stored, params);
