// Which files a package may hold. Everything else is refused, because a helper script or a note that was left there by
// accident would become public with the next push.
import { type Group, packageOf } from "../packages.ts";

const everywhere = ["package.json", "tsconfig.json", "README.md"];
const manifests: Partial<Record<Group, string>> = {
  capabilities: "capability.manifest.json",
  plugins: "plugin.manifest.json",
};

function mayHold(group: Group, path: string): boolean {
  return (
    everywhere.includes(path) ||
    path === manifests[group] ||
    /^(?:src|test)\/.*\.ts$/u.test(path) ||
    /^test\/(?:.*\/)?fixtures\//u.test(path) ||
    (group === "plugins" && /^schema\/.*\.json$/u.test(path))
  );
}

/** `paths` are those of all files in the repository, not only of code. */
export function checkPackageFiles(paths: string[]): string[] {
  return paths.flatMap((path) => {
    const item = packageOf(path);
    if (item !== undefined && path.endsWith("/package.json") && path !== `${item.folder}/package.json`) {
      return [
        `${path}: a package has one package.json, in ${item.folder}/ (file rule). Another one could make the .ts files ` +
          "beside it CommonJS, where the import rules do not see what they load. A test that needs one writes it to a " +
          "temporary folder.",
      ];
    }
    if (item === undefined || item.group === "apps" || mayHold(item.group, path.slice(item.folder.length + 1))) {
      return [];
    }
    const { group, folder } = item;
    const beside = [...everywhere, manifests[group]].filter((name) => name !== undefined).join(", ");
    return [
      `${path}: a package may not hold this file (file rule). Code goes in src/ and test/ and ends in .ts, and what tests ` +
        `read goes in test/fixtures/. ${folder}/ itself holds only ${beside}. Helper scripts and notes stay outside the ` +
        "repository.",
    ];
  });
}
