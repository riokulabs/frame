// Amounts that code has calculated, in what it hands to an action or gives back, and what the caller hears if one does not
// fit (RFC 34 rules 21 to 24).
import { type AmountError, amountFor, type CatalogField } from "@unpublished/contracts";
import { isPlain } from "../plain-object.ts";

/**
 * The same values, with each amount as it stands in its field. Only for what code gives: nobody can send a `Decimal`. What
 * is no plain object stays as it is, for the check that follows.
 */
export function withAmounts(fields: Readonly<Record<string, CatalogField>>, given: unknown): unknown {
  if (!isPlain(given)) {
    return given;
  }
  const amounts = Object.entries(fields).flatMap(([name, { type, settings }]) => {
    const value: unknown = Object.getOwnPropertyDescriptor(given, name)?.value;
    const amount = amountFor({ ...settings, type }, value);
    return amount === value ? [] : [[name, amount] as const];
  });
  return amounts.length === 0 ? given : { ...given, ...Object.fromEntries(amounts) };
}

/** What the caller hears, behind the name of the action. No text has an amount or a currency. */
export function saysOfAmount({ code, places }: AmountError): string {
  return code === "decimal.rounding_needed"
    ? `calculated a number with more decimal places than its field, which has ${places ?? "fewer"}`
    : "calculated with amounts in different currencies";
}
