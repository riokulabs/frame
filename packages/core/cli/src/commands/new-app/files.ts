// Every file of a new app (RFC 26 rules 44 to 46). The list is also what `create` may remove after it was stopped.
import { randomBytes, randomInt } from "node:crypto";
import { basename } from "node:path";
import { version } from "../../program.ts";
import { accounts, accountsFile, accountsScript, composeFile, type Engine } from "./database.ts";
import { example } from "./example.ts";
import { firstMigration } from "./first-migration.ts";

export interface NewFile {
  /** From the folder of the app, with "/" between two parts. */
  readonly path: string;
  readonly text: string;
  /** Absent: as the umask of whoever runs this wants it. */
  readonly mode?: number;
}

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

/** 32 bytes in letters that neither a shell, nor YAML, nor SQL reads as something else. */
const password = () => randomBytes(32).toString("base64url");

function environmentFile(engine: Engine, name: string): string {
  // Below those that a system gives away by itself, and mostly free: 5432 often belongs to another database.
  const port = randomInt(20_000, 30_000);
  return `# For this computer alone. It holds passwords, so git ignores it.
APP__CORE__ENVIRONMENT=development
APP__CORE__SIGN_UP=true
APP__CORE__APP_KEY=env:APP_KEY
APP__CORE__DATABASE_ENGINE=${engine}
APP__CORE__DATABASE_HOST=127.0.0.1
APP__CORE__DATABASE_PORT=${port}
APP__CORE__DATABASE_NAME=${name.replaceAll("-", "_")}_dev
APP__CORE__DATABASE_USER=${accounts.app}
APP__CORE__DATABASE_PASSWORD=env:DATABASE_APP_PASSWORD
APP__CORE__DATABASE_MIGRATION_USER=${accounts.migrations}
APP__CORE__DATABASE_MIGRATION_PASSWORD=env:DATABASE_MIGRATION_PASSWORD
APP__CORE__DATABASE_TLS=false
APP_KEY=${password()}
DATABASE_APP_PASSWORD=${password()}
DATABASE_MIGRATION_PASSWORD=${password()}
DATABASE_ADMIN_PASSWORD=${password()}
`;
}

const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

export function newApp(folder: string, engine: Engine): NewFile[] {
  const name = plainName(folder);
  const files = {
    "package.json": json(packageFile(name)),
    "app.config.json": json(configFile(name)),
    "tsconfig.json": json(typescriptFile),
    ".gitignore": "node_modules/\n.env\n.env.*\n.types/\n",
    "compose.yaml": composeFile(engine, `${name}-${randomBytes(4).toString("hex")}`),
    ...example,
    "migrations/20261224000000-first.json": firstMigration,
  };
  return [
    ...Object.entries(files).map(([path, text]) => ({ path, text })),
    // The server reads it as a user of its own. It holds no password.
    { path: accountsFile, text: accountsScript(engine), mode: 0o644 },
    { path: ".env", text: environmentFile(engine, name), mode: 0o600 },
  ];
}
