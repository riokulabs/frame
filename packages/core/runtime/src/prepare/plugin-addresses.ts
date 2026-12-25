// Asks each plugin that answers requests once which addresses it has.
import { type Description, type EntryProblem, type LoadedApp, safeText } from "@unpublished/contracts";
import type { PluginAddresses } from "@unpublished/routes";
import type { Model } from "@unpublished/schema";
import { describedFor } from "../api/api.ts";
import { errorShower } from "../observe/observe.ts";
import type { Catalog } from "./catalog.ts";

export interface AddressesRead {
  readonly edges: readonly PluginAddresses[];
  readonly problems: readonly EntryProblem[];
}

/** Without a catalog, nobody can ask them yet. */
export function pluginAddresses(app: LoadedApp, model: Model, catalog: Catalog | undefined): AddressesRead {
  const problems: EntryProblem[] = [];
  const edges = app.plugins.flatMap(({ name, code, answers = [] }): PluginAddresses[] => {
    const describe = catalog && (() => code.describe?.(describedFor({ ...catalog, app, model }, name)));
    const read = answers.length === 0 || describe === undefined ? undefined : described(app, name, describe);
    problems.push(...(read?.problems ?? []));
    const { routes } = read ?? {};
    return answers.map((address) => ({
      ...{ plugin: name, address },
      ...(routes && { routes: routes.filter((route) => isAt(address, route.address)) }),
    }));
  });
  return { edges, problems };
}

function described(app: LoadedApp, name: string, describe: () => Description | undefined) {
  const plugin = safeText(name);
  const problem = (code: string, message: string, where: readonly string[], fix: string): EntryProblem =>
    app.holdsSecret(message) || app.holdsSecret(fix)
      ? { code, message: `${plugin} has a problem whose text contains a secret.`, where, fix: "look at its settings." }
      : { code, message, where, fix };
  try {
    const result = describe();
    if (result?.ok === false) {
      return {
        problems: result.problems.map(({ code, message, fix }) =>
          problem(safeText(code), safeText(message), [plugin], safeText(fix)),
        ),
      };
    }
    if (result !== undefined && !result.routes.every(({ address }) => isWithMethod.test(address))) {
      throw new TypeError("An address has another form."); // Told below, without what the plugin gave.
    }
    return { routes: result?.routes, problems: [] };
  } catch (error) {
    const { at } = errorShower(app)(error);
    const where = typeof at === "string" ? [plugin] : at;
    const message = `The function describe of ${plugin} gave an error or a wrong form, so nobody knows its addresses.`;
    return { problems: [problem("plugin.describe_failed", message, where, "tell the author of the plugin.")] };
  }
}

/** Such as "GET /api/v1/tickets/{id}". */
const isWithMethod = /^[A-Z]+ \/\S*$/u;

/** `address` has the method in front. */
const isAt = (above: string, address: string): boolean => {
  const path = address.slice(address.indexOf(" ") + 1);
  return path === above || path.startsWith(`${above}/`);
};
