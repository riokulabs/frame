// The names live in identity.json. This finds every file that still shows another one.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./result.ts";

const keys = ["product", "scope", "command"] as const;
type Names = Record<(typeof keys)[number], string>;

/** Whether a line shows `old`, not counting a place inside a current name. */
function shows(line: string, old: string, current: string[]): boolean {
  const covered = current
    .filter((name) => name.includes(old))
    .flatMap((name) =>
      [...line.matchAll(new RegExp(RegExp.escape(name), "gu"))].map(({ index }) => [index, index + name.length]),
    );
  return [...line.matchAll(new RegExp(`(?<![\\w-])${RegExp.escape(old)}(?![\\w-])`, "gu"))].some(
    ({ index }) => !covered.some(([start = 0, end = 0]) => start <= index && index + old.length <= end),
  );
}

export function checkIdentity(folder: string): Result {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", folder, ...args], {
      encoding: "utf8",
      maxBuffer: 1024 ** 3,
      stdio: "pipe",
    });
  const read = (file: string) => readFileSync(join(folder, file), "utf8");
  try {
    const names = JSON.parse(read("identity.json")) as Names;
    const missing = keys.filter((key) => typeof names[key] !== "string" || names[key] === "");
    if (missing.length > 0) {
      return {
        problems: missing.map((key) => `identity.json: "${key}" is missing. Add it.`),
        note: "",
      };
    }
    const current = keys.map((key) => names[key]);
    const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
      .split("\0")
      .filter((file) => file !== "" && file !== "identity.json" && existsSync(join(folder, file)));
    const problems: string[] = [];

    // What must be there.
    if (read("README.md").split("\n")[0] !== `# ${names.product}`) {
      problems.push(`README.md:1: the title must be "# ${names.product}", as in identity.json.`);
    }
    for (const file of files) {
      const directory = /^packages\/([^/]+)\/package\.json$/u.exec(file)?.[1];
      const expected = `${names.scope}/${directory}`;
      if (directory !== undefined && JSON.parse(read(file)).name !== expected) {
        const line =
          read(file)
            .split("\n")
            .findIndex((text) => /^\s*"name":/u.test(text)) + 1;
        problems.push(`${file}:${line}: the name must be "${expected}": the scope in identity.json and the folder.`);
      }
    }

    // What must be gone: every earlier value in the history of identity.json.
    const old = new Map<string, string>();
    for (const commit of git("log", "--format=%H", "--diff-filter=AM", "HEAD", "--", "identity.json").split("\n")) {
      if (commit !== "") {
        const earlier = JSON.parse(git("show", `${commit}:identity.json`)) as Partial<Names>;
        for (const key of keys) {
          const value = earlier[key];
          if (value !== undefined && !current.includes(value)) {
            old.set(value, key);
          }
        }
      }
    }
    if (old.size > 0) {
      for (const file of files) {
        for (const [index, line] of read(file).split("\n").entries()) {
          for (const [value, key] of old) {
            if (shows(line, value, current)) {
              problems.push(
                `${file}:${index + 1}: shows the old ${key} "${value}". Write "${names[key as keyof Names]}", as in identity.json.`,
              );
            }
          }
        }
      }
    }
    return { problems, note: `${files.length} files read` };
  } catch (error) {
    return {
      problems: [`cannot check the names: ${(error as Error).message.trim()}`],
      note: "",
    };
  }
}
