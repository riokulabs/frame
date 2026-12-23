// Writes example packages for the tests of the import rules.
import { posix } from "node:path";

export const manifest = (fields: object = {}) =>
  JSON.stringify({ type: "module", exports: { ".": "./dist/index.js" }, ...fields });
export const workspace = (names: string[]) => Object.fromEntries(names.map((name) => [`@kite/${name}`, "workspace:*"]));
/** The tsconfig.json of a package two folders below packages/, which may import `names` from its own group. */
export const tsconfig = (names: string[], changes: object = {}) =>
  JSON.stringify({
    extends: "../../../tsconfig.base.json",
    compilerOptions: { composite: true, rootDir: "src", outDir: "dist", tsBuildInfoFile: ".tsbuildinfo" },
    include: ["src"],
    references: names.map((name) => ({ path: `../${name}` })),
    ...changes,
  });

export const folderOf = (name: string) => `packages/${name === "testing" ? "public" : "core"}/${name}`;

/** The packages in `mayImport`: those of the core, and `testing`. They follow every rule and list all they may import. */
export const corePackages = (mayImport: Record<string, string[]>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(mayImport).flatMap(([name, others]) => [
      [`${folderOf(name)}/package.json`, manifest({ dependencies: workspace(others) })],
      [
        `${folderOf(name)}/tsconfig.json`,
        tsconfig([], {
          references: others.map((other) => ({ path: posix.relative(folderOf(name), folderOf(other)) })),
        }),
      ],
    ]),
  );
