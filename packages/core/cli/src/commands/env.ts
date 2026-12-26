// `env create`: the files with passwords for an app that somebody cloned (RFC 26 rules 53 to 56).
import { lstat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { neededVariables, readUnlocked } from "@unpublished/kernel";
import { type CliProblem, failed } from "../answer.ts";
import type { Command } from "../options.ts";
import { program } from "../program.ts";
import { engineOption, isEngine, noEngine } from "./engine-option.ts";
import { environmentFiles, howToGiveSecrets, linesToIgnore, plainName, signUpRole, write } from "./new-app/new-app.ts";

type Written = {
  files: string[];
  needed: { name: string; isSecret: boolean }[];
  /** What the app starts without, and only its author can decide. */
  undecided: string[];
};
type NewFiles = ReturnType<typeof environmentFiles>;

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : undefined);

const isThere = (name: string): CliProblem => ({
  ...{ code: "cli.file_exists", where: [name] },
  message: `${name} is there already. Nothing was changed.`,
  fix: "keep it, or move it away yourself. This command never writes over a file.",
});
const notIgnored = (lines: readonly string[]): CliProblem => ({
  ...{ code: "cli.not_ignored", where: [".gitignore"] },
  message: "The new files hold passwords, and Git would take them along. Nothing was written.",
  fix: `add at the end of .gitignore, which has to be a plain file: ${lines.map((line) => `"${line}"`).join(" and ")}, each on a line of its own.`,
});
const noPlace: CliProblem = {
  ...{ code: "cli.invalid_value", where: ["the folder of the app"] },
  message: "The files cannot be written here. Nothing was changed.",
  fix: "look whether you may write in this folder, and whether the disk has room.",
};

/** Also a link to nothing, and a folder. */
async function firstThere(folder: string, names: readonly string[]): Promise<string | undefined> {
  for (const name of names) {
    const found = await lstat(join(folder, name)).catch((error: unknown) => {
      if (codeOf(error) !== "ENOENT") {
        throw error;
      }
    });
    if (found !== undefined) {
      return name;
    }
  }
  return undefined;
}

/** All of them, or none. */
async function writeAll(folder: string, files: NewFiles): Promise<CliProblem | undefined> {
  const done: string[] = [];
  for (const { path, text, mode } of files) {
    try {
      await write(join(folder, path), text, mode);
      done.push(join(folder, path));
    } catch (error) {
      await Promise.all(done.map((one) => unlink(one)));
      return codeOf(error) === "EEXIST" ? isThere(path) : noPlace; // Another run at the same moment was first.
    }
  }
  return undefined;
}

export const envCreate: Command<Written> = {
  name: "env create",
  about: [
    "Write .env and .env.tests.json, for an app that somebody cloned",
    "Both hold new passwords and keys, for this computer alone. It never writes over a file, and only where Git leaves both",
    "out. It runs no code of the app or a plugin, and connects to nothing.",
  ],
  options: { engine: engineOption },
  async run({ folder, options: { engine } }) {
    if (!isEngine(engine)) {
      return failed([noEngine]);
    }
    const name = plainName(folder);
    const there = await firstThere(
      folder,
      environmentFiles(engine, name, { needed: [], hasOneCompany: true }).map(({ path }) => path),
    );
    if (there !== undefined) {
      return failed([isThere(there)]);
    }
    const lines = await linesToIgnore(folder);
    if (lines.length > 0) {
      return failed([notIgnored(lines)]);
    }
    const app = await readUnlocked(folder);
    if (!app.ok) {
      return failed(app.problems);
    }
    const manifests = new Map(app.plugins.map((plugin) => [plugin.name, plugin.manifest]));
    const needed = neededVariables(app.config.settings ?? {}, manifests);
    if (!needed.ok) {
      return failed(needed.problems);
    }
    const { workspaces }: { workspaces?: unknown } = app.config.settings?.["core"] ?? {};
    const hasOneCompany = workspaces !== "many";
    const files = environmentFiles(engine, name, { needed: needed.needed, hasOneCompany });
    const problem = await writeAll(folder, files);
    return problem === undefined
      ? {
          ok: true,
          result: {
            files: files.map(({ path }) => path),
            needed: needed.needed.map((one) => ({ ...one })),
            undecided: hasOneCompany ? [signUpRole] : [],
          },
          problems: [],
        }
      : failed([problem]);
  },
  inWords: ({ files, needed, undecided }) => [
    `Wrote ${files.join(" and ")}, with new passwords for this computer alone.`,
    ...(needed.length === 0 ? [] : ["", "The app needs these too. Write them into .env:", ""]),
    ...needed.map(({ name, isSecret }) => `  ${name}${isSecret ? " (a secret)" : ""}`),
    ...(needed.some(({ isSecret }) => isSecret) ? ["", howToGiveSecrets] : []),
    ...undecided.flatMap((name) => [
      "",
      `Whoever signs up may do nothing yet. Name a role for them in ${name}, if a stranger may have it.`,
    ]),
    "",
    'Look at "git status" before the next commit: neither of the two may stand there.',
    '"docker compose up --detach --wait" now starts a new, empty database. An older one of this app is still there, untouched.',
    `Then "${program} migrate expand" and "${program} start". "${program} member add" lets somebody in who has signed up.`,
  ],
};
