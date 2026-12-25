// Which routes of a plugin wait for a yes of the app. A closed one is as if the plugin did not bring it.
import { type EntryProblem, type Opened, safeText, safeValue } from "@unpublished/contracts";
import type { KnownRoute } from "./read-route.ts";

/** What the app has opened of one plugin, by method and address. */
export interface OpenedByApp {
  /** The key of the plugin, and the name of its package. */
  readonly plugin: string;
  readonly package: string;
  readonly routes: Readonly<Record<string, Opened>>;
}

const configFile = "app.config.json";

/** Nothing for a route that needs no yes. With `writes`, the app gives the right to its action. */
function neededFor({ plugin, isOpen, signed, runsAs, action }: KnownRoute): Opened | undefined {
  const reads = runsAs !== undefined && (isOpen || action === undefined);
  return plugin === undefined || !(isOpen || reads)
    ? undefined
    : {
        ...(isOpen && { from: signed ? ("signed" as const) : ("anyone" as const) }),
        ...(reads && { runsAs: true as const }),
      };
}

const givenFor = ({ name, plugin }: KnownRoute, all: readonly OpenedByApp[]): Opened | undefined => {
  const routes = all.find((one) => one.plugin === plugin)?.routes ?? {};
  return Object.hasOwn(routes, name) ? routes[name] : undefined;
};

/** The yes has to say the same as the route: one for less would open what nobody has seen. */
export function isClosed(route: KnownRoute, all: readonly OpenedByApp[]): boolean {
  const needed = neededFor(route);
  const given = givenFor(route, all);
  return needed !== undefined && (given?.from !== needed.from || given?.runsAs !== needed.runsAs);
}

const whoCalls = { anyone: ["anybody may call it"], signed: ["it takes messages that are signed"] };
const inWords = ({ from, runsAs }: Opened): string =>
  [...(from ? whoCalls[from] : []), ...(runsAs ? ["it reads with the role of the plugin"] : [])].join(", and ") ||
  "nothing";

export function noteOnClosed(route: KnownRoute, all: readonly OpenedByApp[]): EntryProblem {
  const given = givenFor(route, all);
  const needed = neededFor(route) ?? {};
  const from = all.find((one) => one.plugin === route.plugin)?.package ?? "";
  const said =
    given === undefined ? "the app has not opened it" : `the app has opened it for something else: ${inWords(given)}`;
  return {
    code: "route.closed",
    message: `The route ${safeText(route.name)} of the plugin ${safeText(route.plugin ?? "")} is closed, because ${said}. In the plugin, ${inWords(needed)}.`,
    where: [safeText(route.file)],
    fix: `if you want that, write ${safeValue(route.name)}: ${JSON.stringify(needed)} under "mayOpen" for ${safeValue(from)} in ${configFile}.`,
  };
}

/** Otherwise an old yes would count for something new that gets this address later. */
export function uselessYes(
  all: readonly OpenedByApp[],
  { routes, inUse }: { readonly routes: readonly KnownRoute[]; readonly inUse: readonly KnownRoute[] },
): EntryProblem[] {
  return all.flatMap(({ plugin, package: from, routes: opened }) =>
    Object.keys(opened).flatMap((name): EntryProblem[] => {
      const route = routes.find((one) => one.plugin === plugin && one.name === name);
      if (route !== undefined && inUse.includes(route) && neededFor(route) !== undefined) {
        return [];
      }
      const isChanged = route !== undefined && !inUse.includes(route);
      const known = isChanged ? "which the app has replaced or removed" : "which needs no yes";
      const why = route === undefined ? "which this plugin does not have" : known;
      return [
        {
          code: "app.invalid_config",
          message: `"mayOpen" names the route ${safeText(name)} of ${safeText(from)}, ${why}.`,
          where: [`${configFile}: mayOpen[${safeValue(from)}]`],
          fix: 'take it out, or write the method and the address as the plugin has them. The command "routes" shows them.',
        },
      ];
    }),
  );
}
