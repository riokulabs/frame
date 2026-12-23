// Writes example packages for the tests of the import rules.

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

/** The core packages in `mayImport`. They follow every rule and list all they may import. */
export const corePackages = (mayImport: Record<string, string[]>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(mayImport).flatMap(([name, others]) => [
      [`packages/core/${name}/package.json`, manifest({ dependencies: workspace(others) })],
      [`packages/core/${name}/tsconfig.json`, tsconfig(others)],
    ]),
  );
