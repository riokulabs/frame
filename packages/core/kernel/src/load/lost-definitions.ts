// What a plugin defines and does not hand over. It would have no effect, and nobody would notice.
import {
  type Defined,
  type LoadProblem,
  type PluginCode,
  type PluginManifest,
  pluginKinds,
  safeText,
  safeValue,
  watchDefinitions,
} from "@unpublished/contracts";
import { contributed, oldLists } from "./contributions.ts";
import type { HoldsSecret } from "./holds-secret.ts";
import { ownEntry, storedList } from "./plugin-entries.ts";

interface Plugin {
  readonly name: string;
  readonly manifest: PluginManifest;
}
const fromPlugins: readonly string[] = pluginKinds.map(({ kind }) => kind);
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
        const code = loaded.value;
        const old = oldLists.flatMap((name) => storedList(ownEntry(code, name))); // Another problem says that these are lost.
        for (const one of [...contributed(code), ...old]) {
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
      fix: fromPlugins.includes(kind)
        ? `if the plugin is yours, add it to "contributes" in its code, or take it out. Otherwise tell its author.`
        : `a plugin cannot bring a ${kind}. If the plugin is yours, take it out. Otherwise tell its author.`,
    };
  }
}
