// Refuses an outside package that the importing package does not list in its own package.json. Here such an import works
// by accident, because every folder finds what the root installs. For someone who installs only that package, it is missing.
import { isBuiltin } from "node:module";
import { comparisonManifest, inComparison, mayUsePayload } from "../imports/comparison.ts";
import { inServerTests, serverTestManifest } from "../imports/in-servers.ts";
import { type Package, packageOf, packagesOf } from "../packages.ts";
import type { Result } from "../result.ts";
import { type Import, readImports } from "../source.ts";

type Manifest = Partial<Record<string, Record<string, string>>>;

// What each package of core and public may use from outside. The types of a package come with it. A new entry is a pull
// request of its own. Other packages are free, apart from drivers.
const outsideTable: Record<string, string[]> = {
  database: ["kysely", "mariadb", "pg"],
  "frame-telemetry": [
    "@opentelemetry/api",
    "@opentelemetry/exporter-metrics-otlp-proto",
    "@opentelemetry/exporter-trace-otlp-proto",
    "@opentelemetry/resources",
    "@opentelemetry/sdk-metrics",
  ],
  kernel: ["semver"],
  mail: ["nodemailer"],
  testing: ["semver"],
};
const tablePlace = "The table is in scripts/check/outside-packages/outside-packages.ts.";

// They reach a database without the rules of access and workspaces, so only the package `database` may use them. Kysely is
// no driver, but its statements must not come from anywhere else either.
const drivers =
  /^(?:kysely|pg(?:-.*)?|postgres|mysql2?|mariadb|sqlite3?|better-sqlite3|node:sqlite|@libsql\/.*|@electric-sql\/pglite)$/u;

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

/** Why `item` may not use the outside package `name`, whether it lists it or not. */
function refusal({ folder, group, name }: Package, used: string): string | undefined {
  const base = used.replace(/^@types\//u, "");
  if (base === "node") {
    return undefined;
  }
  if (drivers.test(base) && !(group === "core" && name === "database")) {
    return (
      `${folder} may not use "${used}" (driver rule). Only packages/core/database may open a database. ` +
      "Read and write through what your package may import."
    );
  }
  const hasTable = (group === "core" || group === "public") && base !== "node:sqlite";
  return hasTable && !outsideTable[name]?.includes(base)
    ? `${folder} may not use "${used}" (outside table rule). It may use: ${outsideTable[name]?.join(", ") || "nothing"}. ` +
        `Ask first whether Node.js already has it. A new entry is a pull request of its own. ${tablePlace}`
    : undefined;
}

function checkListed(item: Package, lists: Manifest, scope: string): string[] {
  return ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
    Object.keys(lists[field] ?? {})
      .filter((name) => !name.startsWith(`${scope}/`))
      .map((name) => refusal(item, name))
      .filter((reason) => reason !== undefined)
      .map((reason) => `${item.folder}/package.json, ${field}: ${reason}`),
  );
}

/** Node.js follows ".." below a package too, and "%2e" is a dot. */
const leadsOut = (from: string) => !from.startsWith(".") && /[/\\](?:\.|%2e){2}(?:[/\\]|$)/iu.test(from);
const outOfPackage = (from: string) => `"${from}" leads out of the package that it names. Remove the "..".`;

/** What is wrong with one import, apart from its place. `published` has the outside packages that the built types name. */
function checkUse(
  item: Package,
  { file, from = ".", typeOnly }: Import,
  used: string | undefined,
  lists: Manifest,
  published: Set<string | undefined>,
  version: string,
): string | undefined {
  const { folder } = item;
  if (leadsOut(from)) {
    return outOfPackage(from);
  }
  if (used === undefined) {
    return from === "node:sqlite" ? refusal(item, from) : undefined;
  }
  const refused = refusal(item, used);
  if (refused !== undefined) {
    return refused;
  }
  const inTest = file.startsWith(`${folder}/test/`);
  const fields = [
    ...["dependencies", "peerDependencies"],
    ...(inTest ? ["devDependencies", "optionalDependencies"] : []),
    ...(typeOnly && !published.has(used) ? ["devDependencies"] : []),
  ];
  if (fields.some((field) => lists[field]?.[used] !== undefined)) {
    return undefined;
  }
  const reason = typeOnly ? "the types that this package publishes name it" : "the built code loads it";
  const notEnough =
    !inTest && lists.devDependencies?.[used] !== undefined
      ? `"devDependencies" is not enough, because ${reason}. `
      : "";
  return (
    `${folder} does not list "${used}" where this import needs it (outside package rule). ` +
    `${notEnough}Add "${used}": "${version}" to "${inTest ? "devDependencies" : "dependencies"}" in ${folder}/package.json, ` +
    "then run the install command from the README."
  );
}

/**
 * In a folder that is installed on its own, code may use the packages from outside that the folder lists. In the comparison
 * with Payload, only the code in with-payload/ may.
 */
function checkOwnFolder(imports: readonly Import[], place: string, lists: Manifest, scope: string): string[] {
  return imports.flatMap(({ file, line, from = "." }) => {
    const used = outsidePackage(from, scope);
    if (leadsOut(from)) {
      return [`${file}:${line}: ${outOfPackage(from)}`];
    }
    if (used === undefined || used === "node") {
      return [];
    }
    if (inComparison(file) && !mayUsePayload(file)) {
      return [
        `${file}:${line}: "${used}" is not installed here (comparison rule). ` +
          "Code that needs a package from outside stands in comparisons/payload/with-payload/.",
      ];
    }
    return lists.dependencies?.[used] === undefined && lists.devDependencies?.[used] === undefined
      ? [`${file}:${line}: ${place} does not list "${used}" (outside package rule). Add it there.`]
      : [];
  });
}

/**
 * `files` has the text of each file under its path: the code and the package.json of each package, the types that it
 * publishes in dist, and the package.json of the root. `scope` is the npm scope of our packages.
 */
export function checkOutsidePackages(files: Record<string, string>, scope: string): Result {
  const manifest = (file: string): Manifest => JSON.parse(files[file] ?? "{}");
  const versions = manifest("package.json").devDependencies;
  const packages = packagesOf(Object.keys(files));
  const imports = readImports(
    Object.fromEntries(
      Object.entries(files).filter(
        ([file]) => packageOf(file) !== undefined || inComparison(file) || inServerTests(file),
      ),
    ),
  );
  const ownFolders = [
    [inComparison, comparisonManifest],
    [inServerTests, serverTestManifest],
  ] as const;
  const problems = ownFolders.flatMap(([isIn, place]) =>
    checkOwnFolder(
      imports.filter(({ file }) => isIn(file)),
      place,
      manifest(place),
      scope,
    ),
  );
  const outside = new Set<string>();
  for (const item of packages) {
    const { folder } = item;
    const lists = manifest(`${folder}/package.json`);
    problems.push(...checkListed(item, lists, scope));
    if (!Object.keys(files).some((file) => file.startsWith(`${folder}/dist/`))) {
      problems.push(
        `${folder}/dist has no types, so nobody can tell what this package publishes. Run: node --run build`,
      );
      continue;
    }
    const own = imports.filter(({ file }) => file.startsWith(`${folder}/`));
    const isBuilt = ({ file }: Import) => file.startsWith(`${folder}/dist/`);
    const published = new Set(own.filter(isBuilt).map(({ from }) => outsidePackage(from ?? ".", scope)));
    for (const found of own.filter((other) => !isBuilt(other))) {
      const { file, line, from = "." } = found;
      const used = outsidePackage(from, scope);
      if (used !== undefined) {
        outside.add(used);
      }
      const problem = checkUse(item, found, used, lists, published, versions?.[used ?? ""] ?? "<version>");
      if (problem !== undefined) {
        problems.push(`${file}:${line}: ${problem}`);
      }
    }
  }
  return { problems, note: `${outside.size} outside packages in ${packages.length} packages` };
}
