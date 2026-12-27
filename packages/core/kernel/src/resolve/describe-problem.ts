// What a problem says, and how to repair it (RFC 8 rules 29 to 40 and its table of errors).
import { type ResolveCode, type ResolveProblem, safeText, safeValue } from "@unpublished/contracts";
import semver from "semver";
import { authCapability, isCapabilityName, type ManifestFault } from "./check-manifests.ts";
import { rangeFor, releaseOf } from "./framework-range.ts";

/** What the manifests and the app say about one capability. */
export interface Capability {
  offers: { plugin: string; version: string }[];
  needs: ResolveProblem["needs"];
  chosen: string | undefined;
  /** What rules 20 and 21 refuse. It stands neither in `offers` nor in `needs`. */
  invalid: ResolveProblem["invalid"];
}

/** What can be wrong with one capability. A circle has several. */
export type CapabilityCode = Exclude<
  ResolveCode,
  "plugin.circular_need" | "plugin.not_installed" | "plugin.wrong_framework"
>;

type Texts = Pick<ResolveProblem, "message" | "where" | "fix">;

const list = (plugins: readonly string[]) => plugins.map(safeText).join(", ");
const pluginsOf = (entries: readonly { plugin: string }[]) => entries.map(({ plugin }) => plugin);

/** A plugin whose manifest cannot be used (rule 14). */
export function describeManifest(plugin: string, fault: ManifestFault, framework: string): ResolveProblem {
  const { line } = fault;
  if (line === "framework" || line === "misfit") {
    return describeFramework(plugin, line, fault.range, framework);
  }
  return ofManifest(
    line === "package" ? "plugin.not_installed" : "plugin.invalid_manifest",
    plugin,
    describeFile(plugin, line, fault),
  );
}

const ofManifest = (code: ResolveCode, plugin: string, texts: Texts): ResolveProblem => ({
  ...{ code, plugin, providers: [], needs: [], invalid: [], solvedBy: [] },
  ...texts,
});

/** It says for no version, or for others, that it is made. */
function describeFramework(
  plugin: string,
  line: "framework" | "misfit",
  range: unknown,
  framework: string,
): ResolveProblem {
  const shown = safeText(plugin);
  const where = [`${shown}: framework`];
  if (line === "framework") {
    const message =
      range === undefined
        ? `The manifest of ${shown} does not say for which versions of the framework it is made.`
        : `${shown} says that it is made for the framework ${safeValue(range)}. That is no range, never ends, or leaves out a later repair.`;
    const fix = `if the plugin is yours, write "framework": "${rangeFor(framework)}" in its plugin.manifest.json. Otherwise tell its author.`;
    return ofManifest("plugin.invalid_manifest", plugin, { message, where, fix });
  }
  const text = String(range);
  const isForNewer = semver.ltr(releaseOf(framework), text);
  return ofManifest("plugin.wrong_framework", plugin, {
    message: `${shown} is made for the framework ${safeText(text)}, and yours is ${safeText(framework)}.`,
    where,
    fix: isForNewer
      ? `update the framework, or install an older version of ${shown}.`
      : `install a newer version of ${shown}. If there is none, ask its author.`,
  });
}

function describeFile(
  plugin: string,
  line: Exclude<ManifestFault["line"], "framework" | "misfit">,
  { names, mistake }: ManifestFault,
): Texts {
  const shown = safeText(plugin);
  const what = mistake?.what === "comment" ? "a comment. JSON has none" : "a comma too many";
  const wrong = {
    package: `${shown} is not among the installed packages.`,
    file: `${shown} has no plugin.manifest.json that can be read.`,
    json:
      mistake === undefined
        ? `The manifest of ${shown} is not valid JSON, or it has more than 20 levels.`
        : `Line ${mistake.line} of the manifest of ${shown} has ${what}.`,
    twice: `The manifest of ${shown} has a name twice in one object.`,
    content: `The manifest of ${shown} is not an object.`,
    format: `The manifest of ${shown} does not have the format 1.`,
    provides: `"provides" in the manifest of ${shown} is not an object.`,
    requires: `"requires" in the manifest of ${shown} is not an object.`,
    names: `The manifest of ${shown} has names that no capability can have: ${names.map(safeValue).join(", ")}.`,
  };
  return {
    message: wrong[line],
    where: [line === "package" ? "app: plugins" : `${shown}: plugin.manifest.json`],
    fix: line === "package" ? `install ${shown}, or take it out of the plugins.` : `correct the manifest of ${shown}.`,
  };
}

/** A capability that `code` is reported for. */
export function describeProblem(
  code: CapabilityCode,
  name: string,
  { offers, needs, chosen, invalid }: Capability,
  isEnabled: (plugin: string) => boolean,
): ResolveProblem {
  const providers = offers.map(({ plugin, version }) => ({
    plugin,
    version,
    misfits: pluginsOf(needs.filter(({ range }) => !semver.satisfies(version, range))),
  }));
  const fitting = pluginsOf(providers.filter(({ misfits }) => misfits.length === 0));
  const problem = {
    code,
    capability: name,
    ...(chosen === undefined ? {} : { chosen }),
    providers,
    needs,
    invalid,
    solvedBy: code === "plugin.incompatible_capability" ? fitting : [],
  };
  return { ...problem, ...textsOf(problem, name, isEnabled) };
}

/** Plugins that need each other in a circle (RFC 11 rule 4). */
export function describeCircle(circle: NonNullable<ResolveProblem["circle"]>): ResolveProblem {
  const names = circle.map(({ plugin }) => safeText(plugin));
  const steps = circle.map(({ capability }, at) => {
    const next = names[(at + 1) % names.length];
    return `${names[at]} needs ${capability} from ${next}`;
  });
  return {
    code: "plugin.circular_need",
    ...(circle[0] === undefined ? {} : { plugin: circle[0].plugin }),
    providers: [],
    needs: [],
    invalid: [],
    solvedBy: [],
    circle,
    message: [`${names.slice(0, -1).join(", ")} and ${names.at(-1)} need each other in a circle.`, ...steps].join("\n"),
    where: circle.map(({ capability }, at) => `${names[at]}: requires[${safeValue(capability)}]`),
    fix: "choose another provider for one of these capabilities, or disable one of the plugins.",
  };
}

function textsOf(
  problem: Omit<ResolveProblem, keyof Texts> & { code: CapabilityCode },
  name: string,
  isEnabled: (plugin: string) => boolean,
): Texts {
  const { chosen = "", providers, needs, invalid } = problem;
  const capability = isCapabilityName(name) ? name : safeValue(name);
  const place = (plugin: string, field: string) => `${safeText(plugin)}: ${field}[${safeValue(name)}]`;
  const where = [`app: providers[${safeValue(name)}]`];
  const message = (wrong: string) => [wrong, describeProviders(providers), describeNeeds(needs)].join("\n");
  const choose = "choose one of the providers.";
  switch (problem.code) {
    case "plugin.invalid_manifest":
      return {
        message: invalid.map((value) => describeInvalid(value, capability)).join("\n"),
        where: invalid.map(({ plugin, field }) => place(plugin, field)),
        fix: fixInvalid(invalid, name),
      };
    case "plugin.invalid_choice": {
      const wrong = isEnabled(chosen) ? "does not provide it" : "is not enabled";
      const enable = `there is no plugin to choose, so enable one that provides ${capability}.`;
      return {
        message: message(`${safeText(chosen)} is chosen for ${capability}, but ${wrong}.`),
        where,
        fix: providers.length === 0 ? enable : choose,
      };
    }
    case "plugin.missing_capability": {
      const users = list(pluginsOf(needs));
      return {
        message: message(`${capability} has no provider.`),
        where: needs.map(({ plugin }) => place(plugin, "requires")),
        fix: `enable a plugin that provides ${capability}, or disable those that need it: ${users}.`,
      };
    }
    case "plugin.several_providers":
      return {
        message: message(`${capability} has ${providers.length} providers, and none is chosen.`),
        where,
        fix: choose,
      };
    case "plugin.not_chosen":
      return { ...describeUnchosen(providers), where };
    case "plugin.incompatible_capability": {
      const settled = providers.filter(({ plugin }) => problem.chosen === undefined || plugin === chosen);
      const misfits = settled.flatMap((provider) => provider.misfits);
      const provider = list(pluginsOf(settled));
      const change = `one must change: the provider ${provider}, or what it does not fit: ${list(misfits)}.`;
      return {
        message: message(`${capability} comes from ${provider}, which does not fit every need.`),
        where: misfits.map((plugin) => place(plugin, "requires")),
        fix: problem.solvedBy.length > 0 ? `choose one of these: ${list(problem.solvedBy)}.` : change,
      };
    }
  }
}

/** For `core.auth` alone. A plugin does not get this place by being installed (RFC 45 rule 2). */
function describeUnchosen(providers: ResolveProblem["providers"]): Pick<Texts, "message" | "fix"> {
  const shown = providers.map(({ plugin, version }) => `${safeText(plugin)} ${safeText(version)}`);
  const [only, second] = pluginsOf(providers);
  const isAlone = only !== undefined && second === undefined;
  const missing = isAlone ? "that it may" : "which one may";
  const choice = `"${authCapability}": ${isAlone ? safeValue(only) : '"<plugin>"'} under "providers"`;
  return {
    message: [
      `${[shown.slice(0, -1).join(", "), ...shown.slice(-1)].filter(Boolean).join(" and ")} can sign people in, and the app does not say ${missing}.`,
      `Whoever provides ${authCapability} lets people in, so it is never taken without a choice.`,
    ].join("\n"),
    fix: isAlone
      ? `write ${choice}, or take it out of the plugins.`
      : `write ${choice} with the name of one of them, or take them out of the plugins.`,
  };
}

function describeProviders(providers: ResolveProblem["providers"]): string {
  const shown = providers.map(({ plugin, version, misfits }) => {
    const unfit = misfits.length === 0 ? "" : ` (does not fit ${list(misfits)})`;
    return `${safeText(plugin)} ${safeText(version)}${unfit}`;
  });
  return shown.length === 0 ? "No enabled plugin provides it." : `Providers: ${shown.join(", ")}`;
}

function describeNeeds(needs: ResolveProblem["needs"]): string {
  const shown = needs.map(({ plugin, range }) => `${safeText(plugin)} ${safeText(range)}`);
  return shown.length === 0 ? "No plugin needs it." : `Needed by: ${shown.join(", ")}`;
}

const describeInvalid = ({ plugin, field, value }: ResolveProblem["invalid"][number], capability: string) =>
  field === "provides"
    ? `${safeText(plugin)} provides ${capability} in the version ${safeValue(value)}, which is not an exact version.`
    : capability === authCapability
      ? `${safeText(plugin)} needs ${capability}, and only the framework may call that.`
      : `${safeText(plugin)} needs ${capability} in the range ${safeValue(value)}, which is not a range of versions.`;

function fixInvalid(invalid: ResolveProblem["invalid"], name: string): string {
  const has = (field: string) => invalid.some((value) => value.field === field);
  const version = has("provides") ? ['an exact version such as 1.2.0 under "provides"'] : [];
  if (name === authCapability) {
    const write = version.map((text) => `write ${text}`);
    return `${[...write, ...(has("requires") ? [`take "${name}" out of "requires"`] : [])].join(", and ")}.`;
  }
  const range = has("requires") ? ['a range such as ^1.0 under "requires"'] : [];
  return `write ${[...version, ...range].join(", and ")}.`;
}
