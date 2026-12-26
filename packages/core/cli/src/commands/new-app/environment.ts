// The two files with the passwords of an app, for one computer alone (RFC 26 rules 45, 46 and 53). Each clone needs its own.
import { randomBytes, randomInt } from "node:crypto";
import type { NeededVariable } from "@unpublished/kernel";
import { program } from "../../program.ts";
import { accounts, type Engine } from "./database.ts";

export interface NewFile {
  /** From the folder of the app, with "/" between two parts. */
  readonly path: string;
  readonly text: string;
  /** Absent: as the umask of whoever runs this wants it. */
  readonly mode?: number;
}

export const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
/** 32 bytes in letters that neither a shell, nor YAML, nor SQL reads as something else. */
const password = () => randomBytes(32).toString("base64url");

/** The account for tests may do everything in a database whose name begins with "check_", so none of an app does. */
function databaseName(name: string): string {
  const plain = name.replaceAll("-", "_");
  return /^check(?:_|$)/.test(plain) ? `app_${plain}` : plain;
}

/** The app refuses a secret that stands there itself. */
export const howToGiveSecrets =
  'A secret needs "env:" and the name of a line of its own, as APP__CORE__APP_KEY has it.';

/** Their names alone, as comments. */
function stillNeeded(needed: readonly NeededVariable[]): string {
  const linesOf = (all: readonly NeededVariable[], how: string) =>
    all.length === 0 ? "" : `# ${how}\n${all.map(({ name }) => `# ${name}=\n`).join("")}`;
  const others = needed.filter(({ isSecret }) => !isSecret);
  const secrets = needed.filter(({ isSecret }) => isSecret);
  return `${linesOf(others, 'The app needs these too. Take the "#" away and write the value.')}${linesOf(
    secrets,
    `The app needs these secrets too. Take the "#" away. ${howToGiveSecrets}`,
  )}`;
}

/** The setting with the role of whoever signs up. It stands in `.env` alone: `app.config.json` goes to production. */
export const signUpRole = "APP__CORE__SIGN_UP_ROLE";

/** What this app is: a new one with the role of its example, or one that somebody cloned. */
export type About =
  | { readonly role: string }
  | {
      /** The variables that still have no value. */
      readonly needed: readonly NeededVariable[];
      /** With many companies, nobody gets a role by signing up, and the app does not start with one. */
      readonly hasOneCompany: boolean;
    };

/** In a cloned app, only its author knows what a role may do, so nobody gets one by itself. */
function roleLines(about: About): string {
  if ("role" in about) {
    return `# ${signUpRole} has to be one of the roles in access/. Whoever signs up gets it.\n${signUpRole}=${about.role}\n`;
  }
  return about.hasOneCompany
    ? `# The role that whoever signs up gets, one of those in access/. Without it, "${program} member add" lets them in.\n# ${signUpRole}=\n`
    : "";
}

/** `name` is what `plainName` leaves of the folder. */
export function environmentFiles(engine: Engine, name: string, about: About): NewFile[] {
  // Below those that a system gives away by itself, and mostly free: 5432 often belongs to another database.
  const port = randomInt(20_000, 30_000);
  const database = databaseName(name);
  const ofTests = {
    ...{ engine, host: "127.0.0.1", port, database: `${database}_test` },
    ...{ user: accounts.tests, password: password() },
  };
  const settings = `# For this computer alone. It holds passwords, so git ignores it.
APP__CORE__ENVIRONMENT=development
APP__CORE__SIGN_UP=true
${roleLines(about)}APP__CORE__APP_KEY=env:APP_KEY
APP__CORE__DATABASE_ENGINE=${engine}
APP__CORE__DATABASE_HOST=127.0.0.1
APP__CORE__DATABASE_PORT=${port}
APP__CORE__DATABASE_NAME=${database}_dev
APP__CORE__DATABASE_USER=${accounts.app}
APP__CORE__DATABASE_PASSWORD=env:DATABASE_APP_PASSWORD
APP__CORE__DATABASE_MIGRATION_USER=${accounts.migrations}
APP__CORE__DATABASE_MIGRATION_PASSWORD=env:DATABASE_MIGRATION_PASSWORD
APP__CORE__DATABASE_TLS=false
APP_KEY=${password()}
# From here on, only compose.yaml reads it. Under another name, the project gets a new, empty database.
COMPOSE_PROJECT_NAME=${name}-${randomBytes(4).toString("hex")}
DATABASE_APP_PASSWORD=${password()}
DATABASE_MIGRATION_PASSWORD=${password()}
DATABASE_ADMIN_PASSWORD=${password()}
# For "npm test". These two and the port stand in .env.tests.json too, so change them in both.
DATABASE_TESTS_NAME=${ofTests.database}
DATABASE_TESTS_PASSWORD=${ofTests.password}
${"needed" in about ? stillNeeded(about.needed) : ""}`;
  return [
    { path: ".env", text: settings, mode: 0o600 },
    { path: ".env.tests.json", text: json([ofTests]), mode: 0o600 },
  ];
}
