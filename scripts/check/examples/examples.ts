// The types of each app in examples/. Each is checked alone and by its own settings, as whoever copies it would: the names
// of its collections count for the whole program, so two apps in one would mix.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { isDeepStrictEqual } from "node:util";
// Not from the door of its folder: that takes from other packages, and the checks are loaded before those are built.
import { newApp } from "../../../packages/core/cli/src/commands/new-app/files.ts";
import type { Result } from "../result.ts";

/** The tsconfig.json that `create` writes. With other settings, an example could be right here and wrong for its reader. */
export const settingsOfNewApp: { readonly compilerOptions: Readonly<Record<string, unknown>> } = JSON.parse(
  newApp("example", "postgres").find(({ path }) => path === "tsconfig.json")?.text ?? "",
);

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
  const settings = `${example}/tsconfig.json`;
  if (!files.includes(settings)) {
    return [`${example}: tsconfig.json is missing, so nothing checks the types of this example. Add it.`];
  }
  if (!isDeepStrictEqual(JSON.parse(readFileSync(join(root, settings), "utf8")), settingsOfNewApp)) {
    return [`${settings}: these are not the settings of a new app. Write what "${command} create" writes.`];
  }
  if (!files.some((file) => matchesGlob(file, `${example}/tests/**/*.test.ts`))) {
    return [`${example}: it has no test, so nobody notices when it breaks. Add tests/<name>.test.ts.`];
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
