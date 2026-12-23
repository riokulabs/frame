// An app that TypeScript compiles, and that has nothing of the framework but `sdk`.
import { execFile } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const compiler = join(dirname(fileURLToPath(import.meta.resolve("typescript/package.json"))), "bin/tsc");

/** Gives an app `sdk`, and the `tsconfig.json` of a new one. */
export async function withSdk(app: string): Promise<void> {
  const compilerOptions = { strict: true, target: "es2024", module: "nodenext", types: [], noEmit: true };
  await writeFile(join(app, "package.json"), '{ "type": "module" }');
  await writeFile(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["**/*.ts", ".types/**/*"] }));
  await mkdir(join(app, "node_modules/@unpublished"), { recursive: true });
  await symlink(join(import.meta.dirname, "../../../../public/sdk"), join(app, "node_modules/@unpublished/sdk"));
}

/** Gives the errors, each with the lines that explain it. */
export const compile = (app: string) =>
  new Promise<string[]>((resolve) => {
    execFile(process.execPath, [compiler, "--pretty", "false"], { cwd: app }, (_error, stdout) =>
      resolve(stdout === "" ? [] : stdout.trimEnd().split(/\n(?=\S)/)),
    );
  });
