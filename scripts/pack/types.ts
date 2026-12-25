// The types of a package, each with a map to our TypeScript, so that "go to definition" opens the source.
import { spawnSync } from "node:child_process";
import { cpSync, globSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./sources.ts";

/**
 * The types of a package that is packed in. Ours name them, and an app does not have that package. They get a name that only
 * our package can resolve.
 */
export function copyTypes(name: string, from: string, folder: string): void {
  cpSync(from, join(folder, "types", name), {
    recursive: true,
    filter: (path) => statSync(path).isDirectory() || path.endsWith(".d.ts"),
  });
  for (const file of globSync("**/*.d.ts", { cwd: join(folder, "types") })) {
    const path = join(folder, "types", file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(`"${name}"`, `"#ours/${name}"`));
  }
}

/** `paths` says where a name leads, if not to what is installed. */
export function writeTypes(folder: string, paths: Readonly<Record<string, readonly string[]>> = {}): void {
  const config = join(folder, "tsconfig.json");
  const compilerOptions = {
    ...{ rootDir: "src", outDir: "types", declaration: true, declarationMap: true, emitDeclarationOnly: true },
    ...{ types: ["node"], lib: ["es2024", "esnext"], paths },
  };
  writeFileSync(
    config,
    JSON.stringify({ extends: join(root, "tsconfig.base.json"), compilerOptions, include: ["src"] }),
  );
  const { status, stdout, error } = spawnSync(join(root, "node_modules/.bin/tsc"), ["--project", config], {
    encoding: "utf8",
  });
  rmSync(config);
  if (status !== 0) {
    throw new Error(`The types of ${folder} could not be made. ${error?.message ?? stdout}`);
  }
}
