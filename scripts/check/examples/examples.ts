// The types of each app in examples/. Each is checked alone and by its own settings, as whoever copies it would: the names
// of its collections count for the whole program, so two apps in one would mix.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Result } from "../result.ts";

/** The folders right below examples/. */
const examplesIn = (files: readonly string[]) => [
  ...new Set(files.flatMap((file) => /^examples\/[^/]+(?=\/)/u.exec(file)?.[0] ?? [])),
];

/** `files` are those of the repository, and `command` is the name of our command line. */
export function checkExamples(root: string, files: readonly string[], command: string): Result {
  const examples = examplesIn(files);
  return {
    problems: examples.flatMap((example) => problemsOf(root, example, files, command)),
    note: `${examples.length} examples`,
  };
}

function problemsOf(root: string, example: string, files: readonly string[], command: string): string[] {
  if (!files.includes(`${example}/tsconfig.json`)) {
    return [`${example}: tsconfig.json is missing, so nothing checks the types of this example. Add it.`];
  }
  const steps = [
    [command, "types"], // Writes the names of the collections, which git ignores.
    ["tsc", "--project", "tsconfig.json"],
  ] as const;
  for (const [program, ...options] of steps) {
    const { status, error, stdout, stderr } = spawnSync(join(root, "node_modules/.bin", program), options, {
      cwd: join(root, example),
      encoding: "utf8",
    });
    if (status !== 0) {
      const said = error?.message ?? `${stdout}${stderr}`.trim();
      return [`${example}: ${program} ${options.join(" ")} failed.\n${said}`];
    }
  }
  return [];
}
