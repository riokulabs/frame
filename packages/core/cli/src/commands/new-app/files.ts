// Every file of a new app (RFC 26 rules 44 to 46). The list is also what `create` may remove after it was stopped.
import { basename } from "node:path";
import { version } from "../../program.ts";
import { accountsFile, accountsScript, composeFile, type Engine } from "./database.ts";
import { environmentFiles, json, type NewFile } from "./environment.ts";
import { example, exampleRole } from "./example.ts";
import { firstMigration } from "./first-migration.ts";

/** What is left of any name of a folder in the letters that npm, Docker and a database all take. */
export function plainName(folder: string): string {
  const kept = basename(folder)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(kept) ? kept : `app-${kept}`;
}

const packageFile = (name: string) => ({
  name,
  version: "0.1.0", // Without one, the log in production cannot say which release runs.
  private: true,
  type: "module",
  scripts: { test: "node --test" },
  dependencies: Object.fromEntries(
    // Whole names, because the packing translates them.
    ["@unpublished/auth-better", "@unpublished/cli", "@unpublished/edge-rest", "@unpublished/sdk"].map((name) => [
      name,
      version,
    ]),
  ),
  devDependencies: { "@types/node": "26.6.12", typescript: "7.0.2" },
});

const configFile = (app: string) => ({
  app,
  plugins: ["@unpublished/edge-rest", "@unpublished/auth-better"],
  providers: { "core.auth": "@unpublished/auth-better" },
});

const typescriptFile = {
  compilerOptions: {
    module: "nodenext",
    target: "es2024",
    types: ["node"],
    strict: true,
    noEmit: true,
    // Node.js finds a file of the app only by its whole name, such as "../services/pricing.ts".
    allowImportingTsExtensions: true,
  },
  include: ["**/*.ts", ".types/**/*"],
};

/** What stays on the computer of the developer. */
const ignored = "node_modules/\n.env\n.env.*\n.types/\n.run/\n";

export function newApp(folder: string, engine: Engine): NewFile[] {
  const name = plainName(folder);
  const files = {
    "package.json": json(packageFile(name)),
    "app.config.json": json(configFile(name)),
    "tsconfig.json": json(typescriptFile),
    ".gitignore": ignored,
    // An image gets its settings from outside. With .env in it, it would have those of a developer, and with .run their key.
    ".dockerignore": `${ignored}.git/\n`,
    "compose.yaml": composeFile(engine),
    ...example,
    "migrations/20261224000000-first.json": firstMigration,
  };
  return [
    ...Object.entries(files).map(([path, text]) => ({ path, text })),
    // The server reads it as a user of its own. It holds no password.
    { path: accountsFile, text: accountsScript(engine), mode: 0o644 },
    ...environmentFiles(engine, name, { role: exampleRole }),
  ];
}
