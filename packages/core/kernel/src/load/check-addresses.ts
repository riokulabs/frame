// The addresses at which plugins answer requests, before any of their code runs (RFC 36 rule 24).
import { type LoadProblem, safeText, safeValue } from "@unpublished/contracts";
import { invalid, ownEntry, type PluginToCheck } from "./check-keys.ts";

const mostAddresses = 10;
const addressForm = /^(?:\/[a-z0-9-]+){1,4}$/;
/** What stands behind it is the name of a workspace (RFC 36 rule 14). */
const ofWorkspaces = "/w";

const listFix = `"answers" is a list of 1 to ${mostAddresses} addresses, or is left out.`;
const addressFix =
  'an address is "/" and a name, up to four times, such as "/api/ping". A name has only letters from a to z, digits ' +
  'and hyphens, and the first one is not "w".';

/** The address and each one that it begins with, in whole parts: "/api/ping" gives "/api" and "/api/ping". */
function beginningsOf(address: string): string[] {
  const parts = address.split("/").slice(1);
  return parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
}

const isAddress = (value: unknown): value is string =>
  typeof value === "string" && addressForm.test(value) && beginningsOf(value)[0] !== ofWorkspaces;

function checkForm({ name, manifest }: PluginToCheck): LoadProblem[] {
  const answers = ownEntry(manifest, "answers");
  if (answers === undefined) {
    return [];
  }
  if (!Array.isArray(answers)) {
    return [invalid(name, "answers", `has the addresses ${safeValue(answers)}, which are no list.`, listFix)];
  }
  if (answers.length === 0 || answers.length > mostAddresses) {
    return [invalid(name, "answers", `has a list of ${answers.length} addresses.`, listFix)];
  }
  return answers.flatMap((address: unknown, index) =>
    isAddress(address)
      ? []
      : [invalid(name, `answers[${index}]`, `has the address ${safeValue(address)}, which cannot be one.`, addressFix)],
  );
}

interface Answering {
  readonly plugin: string;
  readonly address: string;
  readonly index: number;
}
const placeOf = ({ plugin, index }: Answering) => `${safeText(plugin)}: answers[${index}]`;

/** One problem for each two plugins, with every place where one of them is in the way of the other. */
function findTaken(all: readonly Answering[]): LoadProblem[] {
  const byAddress = Map.groupBy(all, ({ address }) => address);
  const clashes = all.flatMap((inner) =>
    beginningsOf(inner.address)
      .flatMap((beginning) => byAddress.get(beginning) ?? [])
      .filter(({ plugin }) => plugin !== inner.plugin)
      .map((outer) => (outer.plugin < inner.plugin ? ([outer, inner] as const) : ([inner, outer] as const))),
  );
  const byPlugins = Map.groupBy(clashes, ([a, b]) => JSON.stringify([a.plugin, b.plugin]));
  return [...byPlugins]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([, [first, ...others]]) => {
      if (first === undefined) {
        return [];
      }
      const [a, b] = first;
      return {
        code: "plugin.address_taken",
        plugins: [a.plugin, b.plugin],
        message:
          `${safeText(a.plugin)} answers at ${a.address}, and ${safeText(b.plugin)} at ${b.address}. ` +
          "Some requests would be for both.",
        where: [...new Set([first, ...others].flatMap((pair) => pair.map(placeOf)))],
        fix: "disable one of the two plugins.",
      };
    });
}

/** Every address that is none, by the package's name, and then every two plugins that cannot both answer. */
export function checkAddresses(plugins: readonly PluginToCheck[]): LoadProblem[] {
  const sorted = plugins.toSorted((a, b) => (a.name < b.name ? -1 : 1));
  const all = sorted.flatMap(({ name, manifest }) => {
    const answers = ownEntry(manifest, "answers");
    return (Array.isArray(answers) ? answers : []).flatMap((address: unknown, index): Answering[] =>
      isAddress(address) ? [{ plugin: name, address, index }] : [],
    );
  });
  return [...sorted.flatMap(checkForm), ...findTaken(all)];
}
