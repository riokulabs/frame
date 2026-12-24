// Refuses package versions younger than 7 days. The package manager has the same rule, but it looks
// only when it installs. This looks at every version in the lock file, each time.
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { repositoryFiles } from "../files.ts";
import { explain, type Result } from "../result.ts";
import { comparisonPackages, type Locked } from "./comparison.ts";

const minimumDays = 7;
const day = 24 * 60 * 60 * 1000;
const registry = "https://registry.npmjs.org";

// Line breaks for YAML or npm that are none here, and tabs.
const otherLineBreak = /[\t\r\u0085\u2028\u2029\uFEFF]/u;

export interface Package {
  name: string;
  version: string;
}

// The pieces of a line in pnpm-lock.yaml, in the one spelling that pnpm writes.
const name = String.raw`(?:@[\w.~-]+\/)?[\w.~-]+`;
const version = String.raw`\d+\.\d+\.\d+(?:[-+][\w.+-]+)?`;
const peers = String.raw`(?:\([\w@./+~()-]+\))?`;
const key = (text: string) => `(?:${text}|'${text}')`;
const text = String.raw`(?:'(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^\s'"[\]{}<>|*&!%#@\x60,?:-].*)`;
const items = String.raw`(?:'[^']*'|"[^"\\]*"|[^'"[\]{}#])*`;
const lines = (...patterns: string[]) => new RegExp(`^(?:${patterns.join("|")})$`, "u");

/** Every line that may stand in each part of the lock file, apart from the line that starts a package. */
const known: Record<string, RegExp> = {
  "settings:": lines(String.raw`  \w+: (?:true|false|\d+)`),
  "importers:": lines(
    String.raw`  ${key(String.raw`[\w./-]+`)}:(?: \{\})?`,
    "    configDependencies: \\{\\}",
    "    (?:d|devD|optionalD|packageManagerD)ependencies:",
    `      ${key(name)}:`,
    `        specifier: ${text}`,
    `        version: ${key(`(?:${name}@)?${version}${peers}`)}`,
    String.raw`        version: link:(?:\.\./|\.\./\.\./(?:packages/)?[\w-]+/|packages/[\w-]+/|apps/)[\w-]+`,
  ),
  "packages:": lines(
    String.raw`    resolution: \{integrity: sha\d+-[\w+/]+=*\}`,
    String.raw`    (?:cpu|os|libc): \[${items}\]`,
    String.raw`    engines: \{${items}\}`,
    "    hasBin: true",
    `    deprecated: (?:${text}|[|>]-?)`,
    "    (?:bundledDependencies|peerDependencies|peerDependenciesMeta):",
    `      - ${key(name)}`,
    `      ${key(name)}:(?: ${text})?`,
    "        optional: true",
  ),
  "snapshots:": lines(
    "    (?:dependencies|optionalDependencies|transitivePeerDependencies):",
    "    optional: true",
    `      - ${key(name)}`,
    `      ${key(name)}: ${key(`(?:${name}@)?${version}${peers}`)}`,
  ),
};

/**
 * Reads the `packages` part of every document in pnpm-lock.yaml. pnpm reads the file as YAML, where one thing can be
 * written in many ways. So each line must have the form that pnpm itself writes, and anything else is refused.
 */
export function lockedPackages(lock: string): Package[] {
  const versions = [...lock.matchAll(/^lockfileVersion: (.*)$/gmu)].map((match) => match[1]);
  if (versions.some((found) => found !== "'9.0'")) {
    throw new Error(`pnpm-lock.yaml has lockfileVersion ${versions.join(", ")}. Teach package-age.ts to read it.`);
  }
  if (otherLineBreak.test(lock)) {
    throw new Error("pnpm-lock.yaml has a line break or tab that pnpm does not write. Restore the file.");
  }
  const found = new Map<string, Package>();
  const snapshots = new Map<string, string>();
  let part = "";
  let insideText = false;
  for (const [index, line] of lock.split("\n").entries()) {
    const place = `pnpm-lock.yaml, line ${index + 1}`;
    insideText &&= line === "" || line.startsWith("      ");
    if (line === "" || insideText) {
      continue;
    }
    if (line === "---" || line === "lockfileVersion: '9.0'") {
      part = "";
      continue;
    }
    if (Object.hasOwn(known, line)) {
      part = line;
      continue;
    }
    if (part === "packages:" || part === "snapshots:") {
      const start = /^ {2}(?:'([^'\s]+)'|([^'"\s?&*!#][^'"\s]*)):( \{\})?$/u.exec(line);
      const [, packageName = "", packageVersion = ""] =
        new RegExp(`^(${name})@(.+)$`, "u").exec(start?.[1] ?? start?.[2] ?? "") ?? [];
      if (packageName !== "") {
        const exact = new RegExp(`^(${version})${part === "snapshots:" ? peers : ""}$`, "u").exec(packageVersion)?.[1];
        if (exact === undefined) {
          throw new Error(
            `${place}: ${packageName}@${packageVersion} does not come from the registry, so its age is unknown. Remove it.`,
          );
        }
        if (part === "packages:") {
          found.set(`${packageName}@${exact}`, { name: packageName, version: exact });
        } else {
          snapshots.set(`${packageName}@${exact}`, place);
        }
        continue;
      }
    }
    if (known[part]?.test(line) !== true) {
      throw new Error(
        /\btarball\b/u.test(line)
          ? `${place}: the package comes from an address outside the registry. Remove "tarball".`
          : `${place}: cannot read "${line.trim()}". Restore the file and run the install command from the README. ` +
              "If pnpm writes the same line again, teach package-age.ts to read it.",
      );
    }
    insideText = /^ {4}deprecated: [|>]-?$/u.test(line);
  }
  if (found.size === 0) {
    throw new Error("pnpm-lock.yaml lists no packages. Run the install command from the README.");
  }
  for (const [id, place] of snapshots) {
    if (!found.has(id)) {
      throw new Error(`${place}: ${id} is not in the packages part, so it was not checked. Restore the file.`);
    }
  }
  return [...found.values()];
}

const ourFolder = /^(?:\.|packages\/[\w-]+\/[\w-]+|apps\/[\w-]+(?:\/plugins\/[\w-]+)?)$/u;

/**
 * Refuses what one of our packages gets under another name, or from a folder that is none of them. pnpm installs the
 * first without a word, also when package.json looks harmless. Only for a lock file that `lockedPackages` has accepted.
 */
export function checkImporters(lock: string): string[] {
  const problems: string[] = [];
  const links: { target: string; problem: string }[] = [];
  const importers = new Set<string>();
  let part = "";
  let importer = "";
  let dependency = "";
  for (const [index, line] of lock.split("\n").entries()) {
    part = /^\S/u.test(line) ? line : part;
    if (part !== "importers:") {
      continue;
    }
    const place = `pnpm-lock.yaml, line ${index + 1}`;
    const [, indent, key = ""] = /^( {2}| {6})'?([^\s':]+)'?:(?: \{\})?$/u.exec(line) ?? [];
    if (indent?.length === 2) {
      importer = key;
      importers.add(key);
      if (!ourFolder.test(key)) {
        problems.push(`${place}: ${key} is none of our packages. Remove it.`);
      }
    } else if (indent !== undefined) {
      dependency = key;
    }
    const version = /^ {8}version: '?([^']+)'?$/u.exec(line)?.[1] ?? "";
    const real = /^((?:@[^/]+\/)?[^@/(]+)@/u.exec(version)?.[1];
    if (version.startsWith("link:")) {
      const target = posix.join(importer, version.slice("link:".length));
      const problem = `${place}: "${dependency}" of ${importer} leads to ${target}, which is none of our packages. Remove it.`;
      links.push({ target, problem });
    } else if (real !== undefined) {
      problems.push(
        `${place}: "${dependency}" of ${importer} is really the package "${real}". List it under its own name.`,
      );
    }
  }
  // At the end, because a package can stand below the one that links to it.
  return [...problems, ...links.filter(({ target }) => !importers.has(target)).map(({ problem }) => problem)];
}

export async function publishedDates(name: string): Promise<Record<string, string>> {
  const response = await fetch(`${registry}/${name.replace("/", "%2f")}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return ((await response.json()) as { time?: Record<string, string> }).time ?? {};
}

export async function checkAges(packages: Package[], now: number, dates: typeof publishedDates): Promise<string[]> {
  const byName = Map.groupBy(packages, (item) => item.name);
  const problems = await Promise.all(
    [...byName].map(async ([name, items]) => {
      let times: Record<string, string>;
      try {
        times = await dates(name);
      } catch (error) {
        const { message, cause } = error as Error;
        const reason = cause instanceof Error ? `${message}: ${cause.message}` : message;
        return [`${name}: cannot read the publishing dates (${reason}). Check the network and run again.`];
      }
      return items.flatMap(({ version }) => {
        const published = Date.parse(times[version] ?? "");
        if (Number.isNaN(published)) {
          return [`${name}@${version}: the registry gives no publishing date. Use another version.`];
        }
        const allowed = published + minimumDays * day;
        return now >= allowed
          ? []
          : [
              `${name}@${version} was published on ${new Date(published).toISOString()}, less than ${minimumDays} days ago. ` +
                `Use an older version, or wait until ${new Date(allowed).toISOString()}.`,
            ];
      });
    }),
  );
  return problems.flat();
}

/** The settings that make the package managers refuse young versions and install scripts. */
export function checkSettings(workspace: string, npmrc: string): string[] {
  const problems: string[] = [];
  const ages = [...workspace.matchAll(/^minimumReleaseAge: (\d+)$/gmu)].map((match) => Number(match[1]));
  if (ages.length !== 1 || ages.some((age) => age < minimumDays * 24 * 60)) {
    problems.push(`pnpm-workspace.yaml: set "minimumReleaseAge: ${minimumDays * 24 * 60}" or more, once.`);
  }
  for (const setting of ["minimumReleaseAgeStrict: true", "ignoreScripts: true"]) {
    if (!workspace.split("\n").includes(setting)) {
      problems.push(`pnpm-workspace.yaml: set "${setting}".`);
    }
  }
  // Any other setting could switch the rule off or name another registry, so only these lines may be in the file.
  const allowed =
    /^(?:|#.*|packages:| {2}- (?:packages\/\*|apps)\/\*|minimumReleaseAge: \d+|minimumReleaseAgeStrict: true|ignoreScripts: true|engineStrict: true)$/u;
  const other = workspace.split("\n").findIndex((line) => !allowed.test(line) || otherLineBreak.test(line));
  if (other !== -1) {
    problems.push(
      `pnpm-workspace.yaml:${other + 1}: remove "${workspace.split("\n")[other]?.trim()}". It could weaken the rule. ` +
        "A setting that is really needed must be added to package-age.ts first.",
    );
  }
  // A later line would win over an earlier one, so nothing else may be in this file.
  const needed = [`min-release-age=${minimumDays}`, "ignore-scripts=true"];
  const settings = npmrc.split("\n").map((line) => line.trim());
  for (const setting of needed.filter((line) => !settings.includes(line))) {
    problems.push(`.npmrc: set "${setting}". It covers the download of pnpm itself.`);
  }
  for (const [index, line] of settings.entries()) {
    if ((line !== "" && !/^[#;]/u.test(line) && !needed.includes(line)) || otherLineBreak.test(line)) {
      problems.push(
        `.npmrc:${index + 1}: remove "${line.split("=")[0]?.trim()}". It could weaken the two settings that belong here.`,
      );
    }
  }
  return problems;
}

/** What a lock file has, or why it is refused. So one that nobody can read does not hide what is wrong in the other. */
function attempt(read: () => Locked): Locked {
  try {
    return read();
  } catch (error) {
    return { problems: [explain(error)], packages: [] };
  }
}

function workspacePackages(read: (file: string) => string): Locked {
  const lock = read("pnpm-lock.yaml");
  const packages = lockedPackages(lock);
  const wrong = checkImporters(lock);
  if (wrong.length > 0) {
    return { problems: wrong, packages: [] };
  }
  const manager = /^(pnpm)@(\d+\.\d+\.\d+)$/u.exec(JSON.parse(read("package.json")).packageManager ?? "");
  if (manager === null) {
    return { problems: ['package.json: set "packageManager" to an exact version of pnpm.'], packages: [] };
  }
  packages.push({ name: manager[1] ?? "", version: manager[2] ?? "" });
  return { problems: checkSettings(read("pnpm-workspace.yaml"), read(".npmrc")), packages };
}

export async function checkPackageAge(folder: string, dates = publishedDates): Promise<Result> {
  const read = (file: string) => readFileSync(join(folder, file), "utf8");
  const parts = [
    attempt(() => workspacePackages(read)),
    attempt(() => comparisonPackages(repositoryFiles(folder), read)),
  ];
  const all = parts.flatMap(({ packages }) => packages);
  const packages = [...new Map(all.map((item) => [`${item.name}@${item.version}`, item])).values()];
  const problems = [
    ...parts.flatMap(({ problems: found }) => found),
    ...(await checkAges(packages, Date.now(), dates)),
  ];
  return { problems, note: packages.length === 0 ? "" : `${packages.length} versions looked up` };
}

// CI runs this file by itself before it installs anything, so it may import only Node.js and files of the checks that do the same.
if (import.meta.main) {
  const { problems, note } = await checkPackageAge(join(import.meta.dirname, "../../.."));
  console.log(problems.length === 0 ? `ok     package age (${note})` : `FAILED package age\n${problems.join("\n")}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
