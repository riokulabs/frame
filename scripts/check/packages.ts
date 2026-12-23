// Packages stand in groups, packages/<group>/<name>/, and apps in apps/<name>/, with their own plugins in
// apps/<name>/plugins/<plugin>/. The group says what may be imported.
import { globSync } from "node:fs";

export const groups = ["core", "public", "capabilities", "plugins"] as const;
export type Group = (typeof groups)[number] | "apps";

export interface Package {
  folder: string;
  group: Group;
  name: string;
}

const isGroup = (name: string): name is Group => name === "apps" || (groups as readonly string[]).includes(name);

/** The package that a file or folder below it belongs to. */
export function packageOf(path: string): Package | undefined {
  const [, inApp, plugin = ""] = /^(apps\/[^/]+\/plugins\/([^/]+))\//u.exec(path) ?? [];
  if (inApp !== undefined) {
    return { folder: inApp, group: "plugins", name: plugin };
  }
  const [, folder = "", group = "", name = ""] = /^((?:packages\/)?([^/]+)\/([^/]+))\//u.exec(path) ?? [];
  return isGroup(group) && folder.startsWith("packages/") === (group !== "apps") ? { folder, group, name } : undefined;
}

export function packagesOf(paths: string[]): Package[] {
  const found = paths.map(packageOf).filter((item) => item !== undefined);
  return [...new Map(found.map((item) => [item.folder, item])).values()];
}

export const packagesOnDisk = (root: string): Package[] =>
  packagesOf(
    globSync("packages/*/*", { cwd: root, withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `packages/${entry.parentPath.split(/[/\\]/u).at(-1)}/${entry.name}/`),
  );
