// What the printed commands of `create` need from outside: the packages, which nobody can download yet, and a database.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { packAll } from "../../scripts/pack/pack-all.ts";
import { freePort } from "../shared/free-port.ts";

const root = join(import.meta.dirname, "../..");
const run = promisify(execFile);
const manifestOf = async (folder: string) => JSON.parse(await readFile(join(folder, "package.json"), "utf8"));

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
/** An empty database of the server, as a test of an app is told. */
export const testSetup: { engine: "postgres" | "mariadb"; port: number } = JSON.parse(given);
export const { engine } = testSetup;

const otherDriver = { postgres: "mariadb", mariadb: "pg" }[engine];

/** The packages as people will get them. */
export async function packages(t: TestContext): Promise<string> {
  const packed = await mkdtemp(join(tmpdir(), "packed-"));
  t.after(() => rm(packed, { recursive: true }));
  assert.deepEqual((await packAll(packed)).problems, []);
  return packed;
}

/** Where one of our packages has this one of others, which is a link to the same version. */
async function installedHere(name: string): Promise<string> {
  const places = [join(root, "node_modules", name), ...globSync(join(root, "packages/*/*/node_modules", name))];
  const place = places.find((one) => existsSync(one));
  assert.ok(place, `${name} is not installed in this repository`);
  return realpath(place);
}

/**
 * What `npm install` does, without the network: our packages as they were packed, and only those that a package.json names.
 * Those of others are links to the ones of this repository. The driver of the other database is left out: an app has to run
 * without it.
 */
export async function install(app: string, packed: string): Promise<void> {
  const modules = join(app, "node_modules");
  const { dependencies, devDependencies = {} } = await manifestOf(app);
  const wanted = Object.keys({ ...dependencies, ...devDependencies });
  for (const name of wanted) {
    const to = join(modules, name);
    if (existsSync(to) || name === otherDriver) {
      continue;
    }
    await mkdir(dirname(to), { recursive: true });
    if (name.startsWith("@riokulabs/")) {
      const [file = ""] = globSync(`${name.slice(1).replace("/", "-")}-[0-9]*.tgz`, { cwd: packed });
      await mkdir(to);
      await run("tar", ["-xf", join(packed, file), "-C", to, "--strip-components=1"]);
      wanted.push(...Object.keys((await manifestOf(to)).dependencies ?? {}));
    } else {
      await symlink(await installedHere(name), to);
    }
    for (const [command, file] of Object.entries<string>((await manifestOf(to)).bin ?? {})) {
      await mkdir(join(modules, ".bin"), { recursive: true });
      await symlink(join("..", name, file), join(modules, ".bin", command));
    }
  }
}

const settingsOf = async (app: string): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await readFile(join(app, ".env"), "utf8"))
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => line.split("=")),
  );

/**
 * Gives the database of the app a port that no other test has, in both files that name it. The one in them was chosen at
 * random, so another program can sit there.
 */
async function moveDatabase(app: string): Promise<number> {
  const port = await freePort();
  for (const [file, named] of [
    [".env", /(?<=^APP__CORE__DATABASE_PORT=)\d+$/gmu],
    [".env.tests.json", /(?<="port": )\d+/gu],
  ] as const) {
    const path = join(app, file);
    const text = await readFile(path, "utf8");
    assert.equal(text.match(named)?.length, 1, `${file} names one port`);
    await writeFile(path, text.replace(named, String(port)));
  }
  return port;
}

/** Runs in the container of the server that test:db started, as the image runs a script of its own. */
async function inServer(script: string, variables: Record<string, string> = {}): Promise<string> {
  const { stdout: all } = await run("podman", ["ps", "--format", "{{.Names}} {{.Ports}}"]);
  const line = all.split("\n").find((one) => one.includes(`127.0.0.1:${testSetup.port}->`));
  assert.ok(line, "the container of the server is not there");
  const names = Object.keys(variables).flatMap((name) => ["--env", name]);
  const args = ["exec", ...names, line.split(" ")[0] ?? "", "sh", "-c", script];
  return (await run("podman", args, { env: { ...process.env, ...variables } })).stdout;
}
const asAdministrator = {
  postgres: (sql: string) =>
    `psql --username=postgres --no-align --tuples-only --set=ON_ERROR_STOP=1 <<'SQL'\n${sql}\nSQL`,
  mariadb: (sql: string) =>
    `MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --user=root --skip-column-names <<'SQL'\n${sql}\nSQL`,
}[engine];

/**
 * What compose.yaml has the image do, on the server that is there already, and at a port that is free. The test of the package
 * `cli` compares compose.yaml itself.
 */
export async function startDatabase(t: TestContext, app: string): Promise<{ readonly remove: () => Promise<unknown> }> {
  const settings = await settingsOf(app);
  const { APP__CORE__DATABASE_NAME: name = "" } = settings;
  const { DATABASE_APP_PASSWORD = "", DATABASE_MIGRATION_PASSWORD = "" } = settings;
  const { DATABASE_TESTS_NAME = "", DATABASE_TESTS_PASSWORD = "" } = settings;
  const drop = {
    postgres: `DROP DATABASE IF EXISTS ${name} WITH (FORCE);\nDROP DATABASE IF EXISTS ${DATABASE_TESTS_NAME} WITH (FORCE);
DROP ROLE IF EXISTS app;\nDROP ROLE IF EXISTS migrations;\nDROP ROLE IF EXISTS tests;`,
    mariadb: `DROP DATABASE IF EXISTS ${name};\nDROP DATABASE IF EXISTS ${DATABASE_TESTS_NAME};
DROP USER IF EXISTS app@'%', migrations@'%', tests@'%';`,
  }[engine];
  let removal: Promise<unknown> | undefined;
  /** Once: the accounts of the next app have the same names. */
  const removed = () => {
    removal ??= inServer(asAdministrator(drop));
    return removal;
  };
  t.after(removed);
  await inServer(await readFile(join(app, "database-accounts.sh"), "utf8"), {
    ...{ DATABASE_NAME: name, DATABASE_APP_PASSWORD, DATABASE_MIGRATION_PASSWORD },
    ...{ DATABASE_TESTS_NAME, DATABASE_TESTS_PASSWORD },
  });

  // Without `noDelay`, a call to MariaDB waits 40 milliseconds for TCP, and the kit makes thousands.
  const line = createServer({ noDelay: true }, (client) => {
    const real = connect({ port: testSetup.port, host: "127.0.0.1", noDelay: true });
    client.on("error", () => {}).on("close", () => real.destroy());
    real.on("error", () => {}).on("close", () => client.destroy());
    client.pipe(real).pipe(client);
  });
  await once(line.listen(await moveDatabase(app), "127.0.0.1"), "listening");
  t.after(() => line.close());
  return { remove: removed };
}

/** So that everybody who is signed in did it this long ago, by the clock of the server. */
export const signedInBefore = (name: string, seconds: number): Promise<string> =>
  inServer(
    asAdministrator(
      {
        postgres: `\\connect ${name}\nUPDATE sys_sign_in SET made_at = now() - interval '${seconds} seconds';`,
        mariadb: `UPDATE ${name}.sys_sign_in SET made_at = UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND;`,
      }[engine],
    ),
  );

/** What the account of the app may do without `migrate expand`. */
export const rightsOfApp = (name: string): Promise<string> =>
  inServer(
    asAdministrator(
      {
        postgres: `\\connect ${name}
SELECT rolsuper, rolcreatedb, rolcreaterole, has_schema_privilege('app', 'public', 'CREATE') FROM pg_roles WHERE rolname = 'app';`,
        mariadb: "SHOW GRANTS FOR app@'%';",
      }[engine],
    ),
  );

/** What the server says to the account for tests when it wants to read a ticket of the app. */
export async function ticketsForTests(app: string): Promise<string> {
  const { DATABASE_TESTS_PASSWORD = "", APP__CORE__DATABASE_NAME: name = "" } = await settingsOf(app);
  const ask = {
    postgres: `PGPASSWORD="$DATABASE_TESTS_PASSWORD" psql --host=127.0.0.1 --username=tests --dbname=${name} --command='SELECT * FROM ticket'`,
    mariadb: `MYSQL_PWD="$DATABASE_TESTS_PASSWORD" mariadb --host=127.0.0.1 --user=tests --execute='SELECT * FROM ${name}.ticket'`,
  }[engine];
  return inServer(`${ask} 2>&1 || true`, { DATABASE_TESTS_PASSWORD });
}
