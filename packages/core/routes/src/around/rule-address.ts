// The address of a rule around routes, such as "/internal/*", "DELETE /invoices/:id" or "*".
import { safeValue } from "@unpublished/contracts";
import { type AddressPart, type RouteAddress, readRouteAddress } from "../address.ts";

export interface RuleAddress {
  /** Without it, the rule holds for every method. That of GET holds for HEAD too, as a route with GET does. */
  readonly method?: string;
  readonly parts: readonly AddressPart[];
  /** Whether everything below is covered too. */
  readonly coversBelow: boolean;
}

export function readRuleAddress(
  text: string,
): { readonly address: RuleAddress } | { readonly mistake: string; readonly fix: string } {
  const space = text.indexOf(" ");
  const method = space === -1 ? undefined : text.slice(0, space);
  const path = text.slice(space + 1);
  const coversBelow = path === "*" || path.endsWith("/*");
  const top = coversBelow ? path.slice(0, -2) || "/" : path;
  const result = readRouteAddress(`${method ?? "GET"} ${top}`);
  if ("address" in result) {
    const { parts } = result.address;
    return { address: { ...(method !== undefined && { method }), parts, coversBelow } };
  }
  return {
    mistake: `has the address ${safeValue(text)}, which cannot be one`,
    fix: 'write "/internal/*" for this address and all below it, "*" for all routes, or "DELETE /invoices/:id" for one',
  };
}

const fitsLength = ({ parts, coversBelow }: RuleAddress, length: number) =>
  coversBelow ? length >= parts.length : length === parts.length;
const fitsMethod = (rule: RuleAddress, { method }: RouteAddress) => rule.method === undefined || rule.method === method;

/** Whether some request for this route is one for the rule too. */
export const canCover = (rule: RuleAddress, route: RouteAddress): boolean =>
  fitsMethod(rule, route) &&
  fitsLength(rule, route.parts.length) &&
  rule.parts.every((part, index) => {
    const other = route.parts[index];
    return other !== undefined && (!("word" in part) || !("word" in other) || part.word === other.word);
  });

/** `path` is what somebody asked for, in the same decoded parts that the router uses. So no other spelling gets past a rule. */
export const covers = (rule: RuleAddress, route: RouteAddress, path: readonly string[]): boolean =>
  fitsMethod(rule, route) &&
  fitsLength(rule, path.length) &&
  rule.parts.every((part, index) => !("word" in part) || part.word === path[index]);

/** Whether each request for this route is one for the rule too. */
export const alwaysCovers = (rule: RuleAddress, route: RouteAddress): boolean =>
  canCover(rule, route) &&
  rule.parts.every((part, index) => "placeholder" in part || "word" in (route.parts[index] ?? {}));

/**
 * Whether the rule names something at or below the address of a plugin, such as "/api/v1" (`inside`), or covers it
 * together with others (`above`).
 */
export function reachOver({ parts, coversBelow }: RuleAddress, address: string): "inside" | "above" | undefined {
  const words = address.split("/").filter(Boolean);
  const wordAt = (index: number) => {
    const part = parts[index];
    return part !== undefined && "word" in part ? part.word : undefined;
  };
  if (words.every((word, index) => wordAt(index) === word)) {
    return "inside";
  }
  const fits = words.every((word, index) => wordAt(index) === undefined || wordAt(index) === word);
  return fits && (coversBelow || parts.length >= words.length) ? "above" : undefined;
}
