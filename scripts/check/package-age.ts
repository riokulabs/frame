// Refuses package versions younger than 7 days. The package manager has the same rule, but it looks
// only when it installs. This looks at every version in the lock file, each time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { explain, type Result } from "./result.ts";

const minimumDays = 7;
const day = 24 * 60 * 60 * 1000;
const registry = "https://registry.npmjs.org";

export interface Package {
  name: string;
  version: string;
}

/** Reads the `packages` part of every document in pnpm-lock.yaml. Stops at anything it does not know. */
export function lockedPackages(lock: string): Package[] {
  const versions = [...lock.matchAll(/^lockfileVersion: (.*)$/gmu)].map((match) => match[1]);
  if (versions.some((version) => version !== "'9.0'")) {
    throw new Error(`pnpm-lock.yaml has lockfileVersion ${versions.join(", ")}. Teach package-age.ts to read it.`);
  }
  const found = new Map<string, Package>();
  let inside = false;
  for (const [index, line] of lock.split("\n").entries()) {
    const place = `pnpm-lock.yaml, line ${index + 1}`;
    if (/^\S/u.test(line)) {
      inside = line === "packages:";
    } else if (inside && /^ {2}\S/u.test(line)) {
      const key = /^ {2}(?:'([^']+)'|([^\s'?][^\s']*)):$/u.exec(line);
      const parts = /^((?:@[^@/]+\/)?[^@/]+)@(.+)$/u.exec(key?.[1] ?? key?.[2] ?? "");
      if (parts === null) {
        throw new Error(`${place}: cannot read "${line.trim()}". Teach package-age.ts to read it.`);
      }
      const [, name = "", version = ""] = parts;
      if (!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/u.test(version)) {
        throw new Error(
          `${place}: ${name}@${version} does not come from the registry, so its age is unknown. Remove it.`,
        );
      }
      found.set(`${name}@${version}`, { name, version });
    } else if (inside && /\btarball:/u.test(line)) {
      throw new Error(`${place}: the package comes from an address outside the registry. Remove "tarball".`);
    }
  }
  if (found.size === 0) {
    throw new Error("pnpm-lock.yaml lists no packages. Run the install command from the README.");
  }
  return [...found.values()];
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
  const age = Number(/^minimumReleaseAge: (\d+)$/mu.exec(workspace)?.[1] ?? 0);
  if (age < minimumDays * 24 * 60) {
    problems.push(`pnpm-workspace.yaml: set "minimumReleaseAge: ${minimumDays * 24 * 60}" or more.`);
  }
  for (const setting of ["minimumReleaseAgeStrict: true", "ignoreScripts: true"]) {
    if (!workspace.split("\n").includes(setting)) {
      problems.push(`pnpm-workspace.yaml: set "${setting}".`);
    }
  }
  for (const setting of ["minimumReleaseAgeExclude", "trustLockfile", "referenceTime", "allowBuilds"]) {
    if (new RegExp(`^${setting}:`, "mu").test(workspace)) {
      problems.push(`pnpm-workspace.yaml: remove "${setting}". It weakens the rule.`);
    }
  }
  // A later line would win over an earlier one, so nothing else may be in this file.
  const needed = [`min-release-age=${minimumDays}`, "ignore-scripts=true"];
  const lines = npmrc.split("\n").map((line) => line.trim());
  for (const setting of needed.filter((line) => !lines.includes(line))) {
    problems.push(`.npmrc: set "${setting}". It covers the download of pnpm itself.`);
  }
  for (const [index, line] of lines.entries()) {
    if (line !== "" && !/^[#;]/u.test(line) && !needed.includes(line)) {
      problems.push(
        `.npmrc:${index + 1}: remove "${line.split("=")[0]?.trim()}". It could weaken the two settings that belong here.`,
      );
    }
  }
  return problems;
}

export async function checkPackageAge(folder: string): Promise<Result> {
  const read = (file: string) => readFileSync(join(folder, file), "utf8");
  try {
    const packages = lockedPackages(read("pnpm-lock.yaml"));
    const manager = /^(pnpm)@(\d+\.\d+\.\d+)$/u.exec(JSON.parse(read("package.json")).packageManager ?? "");
    if (manager === null) {
      return {
        problems: ['package.json: set "packageManager" to an exact version of pnpm.'],
        note: "",
      };
    }
    packages.push({ name: manager[1] ?? "", version: manager[2] ?? "" });
    const problems = [
      ...checkSettings(read("pnpm-workspace.yaml"), read(".npmrc")),
      ...(await checkAges(packages, Date.now(), publishedDates)),
    ];
    return { problems, note: `${packages.length} versions looked up` };
  } catch (error) {
    return { problems: [explain(error)], note: "" };
  }
}
