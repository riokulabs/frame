// Writes example packages for the tests of the import rules.
import { posix } from "node:path";

// Written by hand from the design, and not read from the check. `testing` and
// `cli` may import all that a running app may use, and the package that wires it together.
const design = `
  contracts:
  conditions: contracts
  schema: contracts conditions
  kernel: contracts
  database: contracts conditions schema
  access: contracts conditions schema
  data: contracts conditions schema database access
  actions: contracts conditions schema access data
  jobs: contracts database data actions
  control-plane: contracts schema database data actions
  http: contracts kernel
  calls: contracts
  mail: contracts
  routes: contracts schema actions
  runtime: contracts conditions schema kernel database access data actions jobs control-plane http calls mail routes frame-telemetry
  cli: contracts conditions schema kernel database access data actions jobs control-plane http calls mail routes runtime
  testing: contracts conditions schema kernel database access data actions jobs control-plane http calls mail routes runtime
  app: contracts runtime
  telemetry: contracts
  frame-telemetry: telemetry
`;
/** Which of these packages may import which. */
export const mayImport: Record<string, string[]> = Object.fromEntries(
  design
    .trim()
    .split("\n")
    .map((line) => line.trim().split(" "))
    .map(([name = "", ...others]) => [name.slice(0, -1), others]),
);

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

const inPublic = ["testing", "app", "telemetry", "frame-telemetry"];
export const folderOf = (name: string) => `packages/${inPublic.includes(name) ? "public" : "core"}/${name}`;

/** The packages in `table`: those of the core, and those in public but `sdk`. They follow every rule and list all they may import. */
export const corePackages = (table: Record<string, string[]> = mayImport): Record<string, string> =>
  Object.fromEntries(
    Object.entries(table).flatMap(([name, others]) => [
      [`${folderOf(name)}/package.json`, manifest({ dependencies: workspace(others) })],
      [
        `${folderOf(name)}/tsconfig.json`,
        tsconfig([], {
          references: others.map((other) => ({ path: posix.relative(folderOf(name), folderOf(other)) })),
        }),
      ],
    ]),
  );
