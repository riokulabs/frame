// An example is written with what others are meant to install, so that whoever copies it can use all of it.
import type { Package } from "../packages.ts";
import { type Import, relativeTarget } from "../source.ts";

const exampleOf = (path: string) => /^examples(?:\/[^/]+)?/u.exec(path)?.[0];
export const inExamples = (path: string) => /^examples(?:\/|$)/u.test(path);

const rule = "(example rule)";

/** Why this file may not reach what it names. For every file of the repository. `scope` is that of our packages. */
export function checkReachOfExamples(
  { file, from = "" }: Import,
  packages: ReadonlyMap<string, Package>,
  scope: string,
): string | undefined {
  const target = relativeTarget(file, from);
  if (!inExamples(file)) {
    return target !== undefined && inExamples(target)
      ? `"${from}" goes into an example ${rule}. Nothing of ours is built on one.`
      : undefined;
  }
  if (target !== undefined) {
    return exampleOf(target) === exampleOf(file)
      ? undefined
      : `"${from}" leaves the example ${rule}. Whoever copies it has only its own folder.`;
  }
  const group = from.startsWith(`${scope}/`) ? packages.get(from.split("/")[1] ?? "")?.group : "plugins";
  return group === "public" || group === "plugins"
    ? undefined
    : `"${from}" is not for apps ${rule}. An example imports only packages of packages/public/ and packages/plugins/.`;
}
