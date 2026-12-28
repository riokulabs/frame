// What npm would install for the comparisons with other frameworks, and for the tests inside other servers. These folders are no part
// of the workspace, so each has a lock file of npm. npm loads what stands in it from any address, so each entry must have
// the one form that is known here.
import type { Package } from "./package-age.ts";

const comparison = "comparisons/payload";
const comparisons = [comparison, "comparisons/fastify-and-nestjs"];
const folders = [...comparisons, "tests/servers"];
const filesOf = (folder: string) => ({
  manifestFile: `${folder}/package.json`,
  lockFile: `${folder}/package-lock.json`,
  settingsFile: `${folder}/.npmrc`,
});
type FolderFiles = ReturnType<typeof filesOf>;
const lockFiles = new Set([
  ...["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "deno.lock"],
]);

const name = String.raw`(?:@[\w~-][\w.~-]*/)?[\w~-][\w.~-]*`;
const place = new RegExp(`^(?:node_modules/${name}/)*node_modules/(${name})$`, "u");
const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u;
const wantedVersion = /^[~^]?\d+\.\d+\.\d+(?:-[\w.-]+)?$/u;
/** One word of a range of versions, such as `>=1.2`, `1.x` or `<`. */
const partOfRange = /^(?:[<>]=?|[=~^])?(?:(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}(?:-[\w.-]+)?(?:\+[\w.-]+)?)?$/u;
/** npm takes a text with such an end for a file, also behind a version. */
const nameOfFile = /\.(?:tgz|tar|tar\.gz)$/iu;
const oneHash = /^sha512-[A-Za-z0-9+/]{86}==$/u;

const listFields = ["dependencies", "devDependencies"] as const;
const fieldsOfEntry = ["dependencies", "optionalDependencies", "peerDependencies"] as const;
const known = {
  manifest: ["name", "private", "type", "description", ...listFields],
  lock: ["name", "lockfileVersion", "requires", "packages"],
  root: ["name", ...listFields],
  // Without `name`, which says that it is really another package, and without `link`.
  entry: [
    ...["version", "resolved", "integrity", ...fieldsOfEntry],
    ...["peerDependenciesMeta", "bundleDependencies", "optional", "dev", "devOptional", "peer", "inBundle"],
    ...["bin", "engines", "os", "cpu", "libc", "license", "funding", "deprecated", "hasInstallScript", "workspaces"],
  ],
};

type Fields = Readonly<Record<string, unknown>>;
export interface Locked {
  readonly problems: string[];
  readonly packages: Package[];
}

/** Which lock files and settings may stand where. `files` are all of the repository. */
export function checkPlaces(files: readonly string[]): string[] {
  const wrong = files.flatMap((file) => {
    const problem = wrongPlace(file);
    return problem === undefined ? [] : [`${file}: ${problem}`];
  });
  const missing = folders.flatMap((folder) => {
    const own = Object.values(filesOf(folder));
    return own
      .filter((file) => own.some((other) => files.includes(other)) && !files.includes(file))
      .map((file) => `${file} is missing. ${own.join(", ")} belong together.`);
  });
  return [...wrong, ...missing];
}

function wrongPlace(file: string): string | undefined {
  const base = file.slice(file.lastIndexOf("/") + 1);
  const known = folders.map((one) => filesOf(one).lockFile);
  if (lockFiles.has(base) && file !== "pnpm-lock.yaml" && !known.includes(file)) {
    return `no check reads this lock file. Remove it. Only pnpm-lock.yaml, ${known.join(" and ")} are read.`;
  }
  const folder = folders.find((one) => file.startsWith(`${one}/`));
  if (folder === undefined) {
    return /^comparisons(?:\/|$)/u.test(file) && file !== "comparisons/README.md"
      ? `the checks know no other folders than ${comparisons.join(" and ")} here. Teach them first, in a pull request of its own.`
      : undefined;
  }
  return ["package.json", ".npmrc"].includes(base) && file !== `${folder}/${base}`
    ? `only the one in ${folder}/ is read. Remove this one.`
    : undefined;
}

/** npm does not read the .npmrc of the root there. A later line would win, so nothing else may stand in it. */
export const checkSettingsOfNpm = (text: string, { settingsFile } = filesOf(comparison)): string[] =>
  text.replace(/\n$/u, "").split("\n").sort().join("\n") === "ignore-scripts=true\nmin-release-age=7"
    ? []
    : [`${settingsFile}: write the lines "ignore-scripts=true" and "min-release-age=7", each once, and nothing else.`];

/** `files` are all of the repository, and `read` gives the text of one. Without the folders there is nothing to say. */
export function npmFolders(files: readonly string[], read: (file: string) => string): Locked {
  const problems = checkPlaces(files);
  const there = folders.map(filesOf).filter(({ lockFile }) => files.includes(lockFile));
  if (problems.length > 0) {
    return { problems, packages: [] };
  }
  const all = there.map((own) => {
    const { problems: wrong, packages } = npmPackages(read(own.manifestFile), read(own.lockFile), own);
    return { problems: [...checkSettingsOfNpm(read(own.settingsFile), own), ...wrong], packages };
  });
  return { problems: all.flatMap((one) => one.problems), packages: all.flatMap((one) => one.packages) };
}

/** `manifest` and `lock` are the texts of the two files. */
export function npmPackages(manifest: string, lock: string, own: FolderFiles = filesOf(comparison)): Locked {
  const { manifestFile, lockFile } = own;
  const problems: string[] = [];
  const read = (file: string, text: string): Fields => {
    try {
      return fieldsOf(JSON.parse(text));
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}. Write plain JSON.`);
      return {};
    }
  };
  const [wanted, locked] = [read(manifestFile, manifest), read(lockFile, lock)];
  if (problems.length > 0) {
    return { problems, packages: [] };
  }
  const { "": root, ...entries } = fieldsOf(locked["packages"]);
  problems.push(
    ...unknownIn(manifestFile, wanted, known.manifest),
    ...(wanted["private"] === true ? [] : [`${manifestFile}: write "private": true. Nobody may publish this folder.`]),
    ...unknownIn(lockFile, locked, known.lock),
    ...(locked["lockfileVersion"] === 3 ? [] : [`${lockFile}: "lockfileVersion" must be 3. Write it with npm 11.`]),
    ...(root === undefined
      ? [`${lockFile}: "packages" has no entry for the folder itself.`]
      : [
          ...unknownIn(lockFile, fieldsOf(root), known.root, " in the entry of the folder itself"),
          ...checkWanted(wanted, fieldsOf(root), entries, own),
        ]),
  );
  const packages: Package[] = [];
  for (const [key, value] of Object.entries(entries)) {
    const entry = fieldsOf(value);
    const wrong = wrongIn(key, entry) ?? wrongAskedBy(key, entry, entries);
    if (wrong === undefined) {
      packages.push({ name: nameAt(key) ?? "", version: String(entry["version"]) });
    } else {
      problems.push(`${lockFile}: "${key}": ${wrong}`);
    }
  }
  return { problems, packages };
}

const fieldsOf = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {};

const nameAt = (key: string) => place.exec(key)?.[1];

const unknownIn = (file: string, fields: Fields, names: readonly string[], where = "") =>
  Object.keys(fields)
    .filter((field) => !names.includes(field))
    .map((field) => `${file}: remove "${field}"${where}. This check does not know what npm does with it.`);

/** Why npm could load something else than the version whose age is looked up. */
function wrongIn(key: string, entry: Fields): string | undefined {
  const found = nameAt(key);
  if (found === undefined) {
    return "this is no package in node_modules. Remove it.";
  }
  const unknown = Object.keys(entry).find((field) => !known.entry.includes(field));
  if (unknown !== undefined) {
    return `remove "${unknown}". Only a package from the registry, under its own name, is accepted.`;
  }
  const { version, resolved, integrity } = entry;
  if (typeof version !== "string" || !exactVersion.test(version)) {
    return '"version" must be an exact version.';
  }
  const address = `https://registry.npmjs.org/${found}/-/${found.split("/").at(-1)}-${version}.tgz`;
  if (resolved !== address) {
    return `"resolved" must be ${address}`;
  }
  return typeof integrity === "string" && oneHash.test(integrity)
    ? undefined
    : '"integrity" must be one value that begins with "sha512-".';
}

const isRange = (wanted: unknown): boolean =>
  typeof wanted === "string" &&
  !nameOfFile.test(wanted) &&
  wanted.split(/ +|\|\|/u).every((part) => part === "-" || partOfRange.test(part));

/** npm loads what an entry asks for, from any address, if no other entry answers it. */
function wrongAskedBy(key: string, entry: Fields, entries: Fields): string | undefined {
  for (const field of fieldsOfEntry) {
    const asked = fieldsOf(entry[field]);
    if (entry[field] !== undefined && entry[field] !== asked) {
      return `"${field}" must have names with versions.`;
    }
    const wrong = Object.entries(asked).find(([, wanted]) => !isRange(wanted));
    if (wrong !== undefined) {
      return `"${wrong[0]}" in "${field}" must be a range of versions, such as "^1.2.0".`;
    }
  }
  const missing = Object.keys(fieldsOf(entry["dependencies"])).find((name) => !isFound(name, key, entries));
  return missing === undefined
    ? undefined
    : `there is no entry for "${missing}", which it depends on. Write the lock file again with npm.`;
}

/** Whether npm finds an entry for it: in the package at `key`, or in one of those around it. */
function isFound(name: string, key: string, entries: Fields): boolean {
  if (entries[`${key}/node_modules/${name}`] !== undefined) {
    return true;
  }
  const end = key.lastIndexOf("/node_modules/");
  return end === -1 ? entries[`node_modules/${name}`] !== undefined : isFound(name, key.slice(0, end), entries);
}

/** What package.json asks for has to be what the lock file answers. Otherwise npm looks for the rest by itself. */
function checkWanted(
  manifest: Fields,
  root: Fields,
  entries: Fields,
  { manifestFile, lockFile }: FolderFiles,
): string[] {
  return listFields.flatMap((field) => {
    const [wanted, locked] = [fieldsOf(manifest[field]), fieldsOf(root[field])];
    return [...new Set([...Object.keys(wanted), ...Object.keys(locked)])].flatMap((name) => {
      const version = wanted[name];
      if (version !== locked[name]) {
        return [`${lockFile}: "${name}" in "${field}" is not the same as in ${manifestFile}. Write it again with npm.`];
      }
      if (typeof version !== "string" || !wantedVersion.test(version) || !isRange(version)) {
        return [`${manifestFile}: "${name}": "${version}" can stand for another package. Write a version.`];
      }
      return entries[`node_modules/${name}`] === undefined ? [`${lockFile} has no "node_modules/${name}".`] : [];
    });
  });
}
