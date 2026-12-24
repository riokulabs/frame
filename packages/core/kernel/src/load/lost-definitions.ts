// An action, a hook or a job that a plugin defines and does not export. It would have no effect, and nobody would notice.
import {
  type Defined,
  type LoadProblem,
  type PluginCode,
  type PluginManifest,
  safeText,
  safeValue,
  watchDefinitions,
} from "@unpublished/contracts";
import type { HoldsSecret } from "./holds-secret.ts";
import { entriesOf, storedList } from "./plugin-entries.ts";

interface Plugin {
  readonly name: string;
  readonly manifest: PluginManifest;
}
/** What the code of a plugin has a list for. */
const listed: readonly string[] = ["action", "hook", "job"];
type Loaded = { value: PluginCode } | { problem: LoadProblem };

export function lostDefinitions(holdsSecret: HoldsSecret) {
  const defined: (Defined & { readonly plugin: Plugin })[] = [];
  const handedOver = new Set<unknown>();
  let isComplete = true;
  return {
    /** Notes what is defined while `load` runs, and what the code then hands over. */
    async watch<L extends Loaded>(plugin: Plugin, load: () => Promise<L>): Promise<L> {
      const stop = watchDefinitions();
      const loaded = await load();
      defined.push(...stop().map((one) => ({ ...one, plugin })));
      if ("problem" in loaded) {
        isComplete = false;
      } else {
        const code = entriesOf(loaded.value);
        for (const one of [code.get("actions"), code.get("hooks"), code.get("jobs")].flatMap(storedList)) {
          handedOver.add(one);
        }
      }
      return loaded;
    },
    /**
     * One that another plugin hands over is not lost: a plugin can import the code of another one, and so load it
     * first. So nothing is lost for sure while the code of one of them could not be loaded.
     */
    problems: (): LoadProblem[] =>
      isComplete ? defined.filter(({ definition }) => !handedOver.has(definition)).map(problemOf) : [],
  };

  function problemOf({ kind, name, plugin }: (typeof defined)[number]): LoadProblem {
    const shown = safeText(plugin.name);
    const which = typeof name === "string" && !holdsSecret(name) ? ` ${safeValue(name)}` : "";
    return {
      code: "plugin.manifest_mismatch",
      plugins: [plugin.name],
      message: `The code of ${shown} defines the ${kind}${which}, and does not hand it over. It would have no effect.`,
      where: [`${shown}: ${safeText(plugin.manifest.module)}`],
      fix: listed.includes(kind)
        ? `if the plugin is yours, add it to the list "${kind}s" of its code, or take it out. Otherwise tell its author.`
        : `a plugin cannot bring a ${kind} yet. If the plugin is yours, take it out. Otherwise tell its author.`,
    };
  }
}
