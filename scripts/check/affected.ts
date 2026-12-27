// Which test files a change can break. A pull request runs only these, and the merge queue runs all of them.
import { changedSince, isText } from "./changed.ts";
import { readFiles, repositoryFiles } from "./files.ts";
import { packageOf } from "./packages.ts";

/** One test at the top. Nothing else imports it, so it can break only itself. What stands beside it is used by many. */
const isTestAtTheTop = (file: string): boolean => /^tests\/[^/]+\.(?:test|db-test|container)\.ts$/u.test(file);
const isInTests = (file: string, folder: string): boolean => file.startsWith(`${folder}/test/`);

interface Used {
  readonly folder: string;
  /** What its code needs. */
  readonly byCode: readonly string[];
  /** What its tests name besides: also by the folder, because some copy a package or start its files. */
  readonly byTests: readonly string[];
}

function readUses(texts: Readonly<Record<string, string>>): readonly Used[] {
  const files = Object.entries(texts);
  const all = files.flatMap(([file, text]) => {
    const folder = packageOf(file)?.folder;
    return file === `${folder}/package.json` ? [{ folder: folder ?? "", manifest: JSON.parse(text) }] : [];
  });
  return all.map(({ folder, manifest }) => {
    const { dependencies, peerDependencies, optionalDependencies, devDependencies } = manifest;
    const needed = { ...dependencies, ...peerDependencies, ...optionalDependencies };
    const own = [
      JSON.stringify(devDependencies ?? {}),
      ...files.flatMap(([file, text]) => (isInTests(file, folder) ? [text] : [])),
    ];
    return {
      folder,
      byCode: all.filter((other) => Object.hasOwn(needed, other.manifest.name)).map((other) => other.folder),
      byTests: all
        .filter((other) => {
          const place = new RegExp(String.raw`\b${other.folder.replace("packages/", "")}(?![\w-])`, "u");
          return own.some((text) => text.includes(`"${other.manifest.name}"`) || place.test(text));
        })
        .map((other) => other.folder),
    };
  });
}

/**
 * Of each package, by its folder: those whose code runs in its tests. What the tests of another package use besides does not
 * count, or nearly all of them would use each other.
 */
function readNeeded(texts: Readonly<Record<string, string>>): ReadonlyMap<string, ReadonlySet<string>> {
  const all = readUses(texts);
  const byCode = new Map(all.map((one) => [one.folder, one.byCode]));
  return new Map(
    all.map(({ folder, byTests }) => {
      const needed = new Set([folder, ...byTests]);
      for (const found of needed) {
        byCode.get(found)?.forEach((other) => void needed.add(other)); // The loop comes to it as well.
      }
      return [folder, needed];
    }),
  );
}

/**
 * Those of `tests` that can notice one of the files in `changed`. `texts` has each `package.json` and the files in the tests
 * of the packages. A changed file that is in no package can break anything, so then it is all of them.
 */
export function affectedTests(
  tests: readonly string[],
  changed: readonly string[],
  texts: Readonly<Record<string, string>>,
): readonly string[] {
  const code = new Set<string>();
  const onlyTests = new Set<string>();
  const alone = new Set<string>();
  for (const file of changed.filter((one) => !isText(one))) {
    const own = packageOf(file);
    if (isTestAtTheTop(file)) {
      alone.add(file);
    } else if (own === undefined) {
      return tests;
    } else if (isInTests(file, own.folder)) {
      onlyTests.add(own.folder);
    } else {
      code.add(own.folder);
    }
  }
  const needed = readNeeded(texts);
  return tests.filter((file) => {
    const folder = packageOf(file)?.folder;
    if (folder === undefined) {
      return code.size > 0 || alone.has(file); // At the top and in the examples they use apps as a whole.
    }
    return onlyTests.has(folder) || !code.isDisjointFrom(needed.get(folder) ?? code);
  });
}

/**
 * Whether the proof that a failure fails the check has to run now. A pull request that touches only the product, its tests or
 * pages cannot change that. Every other file can, such as a setting at the top.
 */
export function mayChangeChecks(root: string, env = process.env): boolean {
  const changed = env["ONLY_AFFECTED"] === "true" ? changedSince(root, env["COMPARED_WITH"] ?? "") : undefined;
  return (
    changed === undefined || changed.some((file) => !/^(?:packages|tests|examples|docs)\//u.test(file) && !isText(file))
  );
}

/** What CI runs now. On your own computer that is all of it. */
export function testsToRun(root: string, tests: readonly string[], env = process.env): readonly string[] {
  const base = env["COMPARED_WITH"];
  const changed = base === undefined ? undefined : changedSince(root, base);
  if (changed === undefined || changed.length === 0) {
    return tests;
  }
  if (changed.every(isText)) {
    return [];
  }
  if (env["ONLY_AFFECTED"] !== "true") {
    return tests;
  }
  const isRead = (file: string) => /^packages\/[^/]+\/[^/]+\/(?:package\.json$|test\/.*\.ts$)/u.test(file);
  return affectedTests(tests, changed, readFiles(root, repositoryFiles(root).filter(isRead)));
}
