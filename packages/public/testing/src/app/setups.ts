// Finds the database server for a test (RFC 33 rules 1, 6 and 9). The file holds passwords, so an error names only the
// file, the setup and the setting.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, safeText, safeValue } from "@unpublished/contracts";
import type { DatabaseOptions } from "@unpublished/database";
import { isObject } from "../promises/promises.ts";

export interface TestSetup {
  readonly engine: "postgres" | "mariadb";
  readonly host: string;
  readonly port?: number;
  /** It has to be empty. Every test gets a database of its own beside it. */
  readonly database: string;
  /** It may create databases. */
  readonly user: string;
  readonly password: string;
  /** The certificate as text. Without it nothing is encrypted, so the server has to be on this computer. */
  readonly ca?: string;
}
/** The file that `APP_TEST_SETUPS_FILE` names, or `.env.tests.json` in the folder of the app. */
export type TestSetups = readonly TestSetup[];

const maximumDepth = 5;
const ownHosts: readonly unknown[] = ["localhost", "127.0.0.1", "::1"];

const isText = (value: unknown) => typeof value === "string" && value !== "";
const settings: Readonly<Record<keyof TestSetup, (value: unknown) => boolean>> = {
  engine: (value) => value === "postgres" || value === "mariadb",
  host: isText,
  port: (value) => value === undefined || (Number.isInteger(value) && Number(value) > 0 && Number(value) < 65_536),
  database: isText,
  user: isText,
  password: (value) => typeof value === "string",
  ca: (value) => value === undefined || isText(value),
};

function noSetup(): Error {
  const message =
    "There is no database server for tests. Write a file that lists one, and name it in APP_TEST_SETUPS_FILE.";
  return Object.assign(new Error(message), { code: "test.no_setup" });
}

/** What is wrong with it, without its values. */
function mistakeIn(setup: unknown): string | undefined {
  if (!isObject(setup)) {
    return "is no object";
  }
  const wrong = Object.entries(settings).find(([name, fits]) => !fits(setup[name]));
  if (wrong !== undefined) {
    return `has no right "${wrong[0]}"`;
  }
  if (Object.keys(setup).some((name) => !Object.hasOwn(settings, name))) {
    return `has a setting that no setup has. There are: ${Object.keys(settings).join(", ")}`;
  }
  return setup["ca"] === undefined && !ownHosts.includes(setup["host"])
    ? 'needs a "ca", because its server is not on this computer'
    : undefined;
}

function readSetups(file: string): readonly TestSetup[] {
  const refuse = (why: string) => new Error(`The list of database servers in ${safeText(file)} ${why}.`);
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    throw refuse(`cannot be read (${(error as NodeJS.ErrnoException).code})`);
  }
  const read = readJson(bytes, maximumDepth, "value");
  if (!read.ok || read.repeatedAt.length > 0 || !Array.isArray(read.value)) {
    throw refuse("is no list in JSON, or names a setting twice");
  }
  for (const [index, setup] of read.value.entries()) {
    const mistake = mistakeIn(setup);
    if (mistake !== undefined) {
      throw refuse(`cannot be used: setup ${index + 1} ${mistake}`);
    }
  }
  return read.value;
}

const optionsOf = ({ database: name, password, ca, ...server }: TestSetup): DatabaseOptions => ({
  ...{ ...server, name, password: { reveal: () => password }, tls: ca === undefined ? false : { ca } },
});

/** With the list of the app itself, which `create` made, unless the variable names one. For the processes of the kit too. */
export function withOwnSetups(folder: string, environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = join(folder, ".env.tests.json");
  return (environment["APP_TEST_SETUPS_FILE"] ?? "") === "" && existsSync(own)
    ? { ...environment, APP_TEST_SETUPS_FILE: own }
    : environment;
}

/** In the order of the list. Without a file there is none. */
export const allSetups = ({ APP_TEST_SETUPS_FILE: file = "" }: NodeJS.ProcessEnv): readonly DatabaseOptions[] =>
  file === "" ? [] : readSetups(file).map(optionsOf);

/** The setup whose place in the list is in `APP_TEST_SETUP`, counted from 1, and otherwise the first. */
export function chosenSetup(environment: NodeJS.ProcessEnv): DatabaseOptions {
  const { APP_TEST_SETUPS_FILE: file = "", APP_TEST_SETUP: place = "1" } = environment;
  const setups = file === "" ? [] : readSetups(file);
  if (setups.length === 0) {
    throw noSetup();
  }
  const setup = /^[1-9]\d*$/.test(place) ? setups[Number(place) - 1] : undefined;
  if (setup === undefined) {
    const range = `has to be a place in the list of ${safeText(file)}: 1 to ${setups.length}`;
    throw new Error(`APP_TEST_SETUP is ${safeValue(place)}, and ${range}.`);
  }
  return optionsOf(setup);
}
