// The example with the tents, for the trials that measure: its companies, and how a server of it starts.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { names, type Tokens } from "../beside/world.ts";
import { type Change, commandIn, copyExample, nodeImage, repository } from "./app.ts";
import type { TrialContainers } from "./containers.ts";
import type { TrialDatabase } from "./database.ts";
import { hello, secret } from "./measuring.ts";
import { inProduction } from "./servers.ts";

const changes: readonly Change[] = [
  {
    file: "access/roles.ts",
    from: 'allow("tent.create"),',
    to: 'allow("tent.create"),\n    allow("tent.update"),\n    allow("core.token.create"),',
  },
  {
    file: "access/roles.ts",
    from: "/** Books for themselves",
    to: 'export const visitor = defineRole("visitor", { grants: [allow("core.token.create")] });\n\n/** Books for themselves',
  },
];

/** The state before the first request is kept under another name, and each start gets a copy of it. */
export const databasesOfTentApp = ["trial", "trial_control"];

export function copyTentApp(folder: string): void {
  copyExample("tent-rental", folder, changes);
  mkdirSync(join(folder, "routes"), { recursive: true });
  writeFileSync(join(folder, "routes/hello.ts"), hello);
}

/** The same key for each server on one database, or its tokens are worth nothing. */
export const environmentOfTentApp = (database: TrialDatabase): Readonly<Record<string, string>> => ({
  ...database.settings,
  APP__CORE__APP_KEY: "env:APP_KEY",
  APP_KEY: secret(),
  APP__CORE__WORKSPACES: "many",
  APP__CORE__CONTROL_DATABASE_NAME: "trial_control",
});

/** Makes the companies, with people and tents. Gives a token for each person. */
export async function prepareTentApp({
  containers,
  database,
  app,
  environment,
  password,
  root = repository,
}: {
  readonly containers: TrialContainers;
  readonly database: TrialDatabase;
  readonly app: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly password: string;
  /** The checkout whose framework runs the app. It stands in this one. */
  readonly root?: string;
}): Promise<Tokens> {
  await database.run("CREATE DATABASE trial_control OWNER migrations TEMPLATE template0 ENCODING 'UTF8'", "postgres");
  const { ended } = containers.start({
    ...{ name: "companies", image: nodeImage, processors: 4, memory: "2g", folder: app },
    environment: { ...environment, [names.password]: password },
    command: ["node", join(import.meta.dirname, "../beside/companies.ts"), commandIn(root)],
    volumes: [`${repository}:${repository}:ro`, `${app}:${app}`],
  });
  const { code, output, errors } = await ended;
  const tokens = /^tokens (.+)$/mu.exec(output)?.[1];
  if (code !== 0 || tokens === undefined) {
    throw new Error(`Our app could not be prepared:\n${output}\n${errors}`);
  }
  return JSON.parse(tokens);
}

/** One process, in production. */
export const serverOfTentApp = (
  app: string,
  environment: Readonly<Record<string, string>>,
  connections: number,
  root = repository,
) => ({
  command: ["node", commandIn(root), "start"],
  folder: app,
  volumes: [`${repository}:${repository}:ro`],
  environment: {
    ...environment,
    ...inProduction,
    APP__CORE__PROCESSES: "1",
    APP__CORE__DATABASE_CONNECTIONS: String(connections),
  },
});

export async function keepAsBefore(database: TrialDatabase, databases: readonly string[]): Promise<void> {
  for (const name of databases) {
    await database.run(`ALTER DATABASE ${name} RENAME TO ${name}_before`, "postgres");
  }
}
export async function copyFromBefore(
  database: TrialDatabase,
  databases: readonly string[],
  owner: string,
): Promise<void> {
  for (const name of databases) {
    await database.run(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, "postgres");
    await database.run(`CREATE DATABASE ${name} OWNER ${owner} TEMPLATE ${name}_before`, "postgres");
    await database.run("ANALYZE", name);
  }
  await database.run("CHECKPOINT", "postgres");
}
