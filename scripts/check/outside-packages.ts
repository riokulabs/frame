// Refuses an outside package that the importing package does not list in its own package.json. Here such an import works
// by accident, because every folder finds what the root installs. For someone who installs only that package, it is missing.
import { isBuiltin } from "node:module";
import type { Result } from "./result.ts";
import { type Import, readImports } from "./source.ts";

type Manifest = Partial<Record<string, Record<string, string>>>;

/** The name of the package that `from` belongs to, or undefined for a file, a built-in module and one of our packages. */
function outsidePackage(from: string, scope: string): string | undefined {
  if (/^(?:[./\\#]|file:)/iu.test(from) || isBuiltin(from) || from.startsWith(`${scope}/`)) {
    return undefined;
  }
  return from
    .split("/")
    .slice(0, from.startsWith("@") ? 2 : 1)
    .join("/");
}

/**
 * `files` has the text of each file under its path: the code and the package.json of each package, the types that it
 * publishes in dist, and the package.json of the root. `scope` is the npm scope of our packages.
 */
export function checkOutsidePackages(files: Record<string, string>, scope: string): Result {
  const manifest = (file: string): Manifest => JSON.parse(files[file] ?? "{}");
  const names = [...new Set(Object.keys(files).flatMap((file) => /^packages\/([^/]+)\//u.exec(file)?.[1] ?? []))];
  const imports = readImports(
    Object.fromEntries(Object.entries(files).filter(([file]) => /^packages\/[^/]+\//u.test(file))),
  );
  const problems: string[] = [];
  const outside = new Set<string>();
  for (const name of names) {
    const folder = `packages/${name}`;
    if (!Object.keys(files).some((file) => file.startsWith(`${folder}/dist/`))) {
      problems.push(
        `${folder}/dist has no types, so nobody can tell what this package publishes. Run: node --run build`,
      );
      continue;
    }
    const own = imports.filter(({ file }) => file.startsWith(`${folder}/`));
    const isBuilt = ({ file }: Import) => file.startsWith(`${folder}/dist/`);
    const published = new Set(own.filter(isBuilt).map(({ from }) => outsidePackage(from ?? ".", scope)));
    const lists = manifest(`${folder}/package.json`);
    for (const item of own.filter((found) => !isBuilt(found))) {
      const { file, line, from = ".", typeOnly } = item;
      // Node.js follows ".." below a package too, and "%2e" is a dot.
      if (!from.startsWith(".") && /[/\\](?:\.|%2e){2}(?:[/\\]|$)/iu.test(from)) {
        problems.push(`${file}:${line}: "${from}" leads out of the package that it names. Remove the "..".`);
        continue;
      }
      const used = outsidePackage(from, scope);
      if (used === undefined) {
        continue;
      }
      outside.add(used);
      const inTest = file.startsWith(`${folder}/test/`);
      const fields = [
        ...["dependencies", "peerDependencies"],
        ...(inTest ? ["devDependencies", "optionalDependencies"] : []),
        ...(typeOnly && !published.has(used) ? ["devDependencies"] : []),
      ];
      if (!fields.some((field) => lists[field]?.[used] !== undefined)) {
        const version = manifest("package.json").devDependencies?.[used] ?? "<version>";
        const reason = typeOnly ? "the types that this package publishes name it" : "the built code loads it";
        const notEnough =
          !inTest && lists.devDependencies?.[used] !== undefined
            ? `"devDependencies" is not enough, because ${reason}. `
            : "";
        problems.push(
          `${file}:${line}: ${folder} does not list "${used}" where this import needs it (outside package rule). ` +
            `${notEnough}Add "${used}": "${version}" to "${inTest ? "devDependencies" : "dependencies"}" in ${folder}/package.json, ` +
            "then run the install command from the README.",
        );
      }
    }
  }
  return { problems, note: `${outside.size} outside packages in ${names.length} packages` };
}
