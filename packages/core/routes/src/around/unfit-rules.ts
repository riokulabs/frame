// Rules that no route has: mostly a slip in the address. One with roles would protect nothing, and nobody would notice.
import { closestName, type EntryProblem, safeText, safeValue } from "@unpublished/contracts";
import type { AddressPart, RouteAddress } from "../address.ts";
import type { KnownRule } from "./read-rule.ts";
import { canCover, type RuleAddress, reachOver } from "./rule-address.ts";

interface Addresses {
  /** Of the app and its plugins, also those that the app has not opened. */
  readonly routes: readonly RouteAddress[];
  /** What plugins answer by themselves. That no rule runs there is said elsewhere. */
  readonly edges: readonly { readonly address: string }[];
}

/** One without roles is only told: its code or its limit is missing. Beside one that stops the app, it is a problem too, so that all are named in one run. */
export function unfitRules(rules: readonly KnownRule[], addresses: Addresses) {
  const unfit = rules.filter(({ address }) => fitsNothing(address, addresses));
  const said = ({ name, file, address }: KnownRule, so: string): EntryProblem => {
    const nearest = nearestTo(address, addresses.routes);
    return {
      code: "around.fits_nothing",
      message: `The rule around ${safeValue(name)} fits no route, so ${so}.`,
      where: [safeText(file)],
      fix:
        nearest === undefined
          ? "correct the address, or take the rule out until its route is there."
          : `write ${safeValue(nearest)} if you mean that.`,
    };
  };
  const all = unfit.map((rule) => said(rule, rule.roles === undefined ? "it never runs" : "its roles protect nothing"));
  const stops = unfit.some(({ roles }) => roles !== undefined);
  return { problems: stops ? all : [], notes: stops ? [] : all };
}

/** One for all routes, such as `*`, has no address that could be wrong. It waits for the first route. */
const fitsNothing = (rule: RuleAddress, { routes, edges }: Addresses): boolean =>
  rule.parts.length > 0 &&
  !routes.some((route) => canCover(rule, route)) &&
  !edges.some(({ address }) => reachOver(rule, address) !== undefined);

/** All that lies below, then an address with a slip of two letters at most, then the same one with another method. */
function nearestTo(rule: RuleAddress, routes: readonly RouteAddress[]): string | undefined {
  const below = { ...rule, coversBelow: true };
  if (routes.some((route) => canCover(below, route))) {
    return textOf(below);
  }
  const { method: _, ...anyMethod } = rule;
  // As long as the rule, and with one sign for each placeholder: its name says nothing about where it fits.
  const near = (of: RuleAddress) => {
    const known = routes
      .filter((route) => of.method === undefined || of.method === route.method)
      .filter(({ parts }) => (of.coversBelow ? parts.length >= of.parts.length : parts.length === of.parts.length))
      .map(({ parts }) => ({ ...of, parts: parts.slice(0, of.parts.length) }));
    const byShape = new Map(known.map((one) => [shapeOf(one.parts), one]));
    const closest = closestName(shapeOf(of.parts), byShape.keys());
    return closest === undefined ? undefined : byShape.get(closest);
  };
  const same = near(rule);
  if (same !== undefined) {
    return textOf(same);
  }
  const other = routes.find((route) => canCover(anyMethod, route));
  return other && textOf({ ...anyMethod, method: other.method });
}

const shapeOf = (parts: readonly AddressPart[]) => parts.map((part) => ("word" in part ? part.word : ":")).join("/");
const textOf = ({ method, parts, coversBelow }: RuleAddress) => {
  const path = parts.map((part) => `/${"word" in part ? part.word : `:${part.placeholder}`}`).join("");
  return `${method === undefined ? "" : `${method} `}${path}${coversBelow ? "/*" : ""}`;
};
