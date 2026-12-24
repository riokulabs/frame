// What the printed commands of `create` need from outside: the packages, which nobody has published, and a database.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { promisify } from "node:util";

const root = join(import.meta.dirname, "../..");
const run = promisify(execFile);
const ours = "@unpublished/";
const manifestOf = async (folder: string) => JSON.parse(await readFile(join(folder, "package.json"), "utf8"));

const given = process.env["TEST_DATABASE"];
assert.ok(given, "TEST_DATABASE is missing. Run these tests with: node --run test:db");
const server: { engine: "postgres" | "mariadb"; port: number } = JSON.parse(given);
export const { engine } = server;

/**
 * What `npm install` does, without the network: each of our packages as it would be published, and only those that a
 * package.json names. Those of others are links to the ones of this repository.
 */
export async function install(t: TestContext, app: string): Promise<void> {
  const modules = join(app, "node_modules");
  const packed = await mkdtemp(join(tmpdir(), "packed-"));
  t.after(() => rm(packed, { recursive: true }));
  const { dependencies, devDependencies } = await manifestOf(app);
  const wanted = new Map<string, string>();
  const outside = new Map(Object.keys(devDependencies).map((name) => [name, root]));
  const need = async (names: readonly string[], from: string): Promise<void> => {
    for (const name of names) {
      if (!name.startsWith(ours)) {
        outside.set(name, from);
      } else if (!wanted.has(name)) {
        const folder = await realpath(join(root, "node_modules", name));
        wanted.set(name, folder);
        await need(Object.keys((await manifestOf(folder)).dependencies ?? {}), folder);
      }
    }
  };
  await need(Object.keys(dependencies), root);
  const offline = { ...process.env, npm_config_offline: "true", npm_config_cache: join(packed, "cache") };
  const { stdout } = await run("npm", ["pack", "--json", "--pack-destination", packed, ...wanted.values()], {
    env: offline,
  });
  const files: { name: string; filename: string }[] = Object.values(JSON.parse(stdout));
  assert.equal(files.length, wanted.size);
  await Promise.all(
    files.map(async ({ name, filename }) => {
      await mkdir(join(modules, name), { recursive: true });
      await run("tar", ["-xf", join(packed, filename), "-C", join(modules, name), "--strip-components=1"]);
    }),
  );
  for (const [name, from] of outside) {
    await mkdir(dirname(join(modules, name)), { recursive: true });
    await symlink(await realpath(join(from, "node_modules", name)), join(modules, name));
  }
  await mkdir(join(modules, ".bin"));
  for (const name of [`${ours}cli`, "typescript"]) {
    for (const [command, file] of Object.entries<string>((await manifestOf(join(modules, name))).bin)) {
      await symlink(join("..", name, file), join(modules, ".bin", command));
      if (name !== "typescript") {
        await chmod(join(modules, name, file), 0o755);
      }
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

/** Runs in the container of the server that test:db started, as the image runs a script of its own. */
async function inServer(script: string, variables: Record<string, string> = {}): Promise<string> {
  const { stdout: all } = await run("podman", ["ps", "--format", "{{.Names}} {{.Ports}}"]);
  const line = all.split("\n").find((one) => one.includes(`127.0.0.1:${server.port}->`));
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
 * What compose.yaml has the image do, on the server that is there already, and at the port that `.env` names. The test of
 * the package `cli` compares compose.yaml itself.
 */
export async function startDatabase(t: TestContext, app: string): Promise<void> {
  const settings = await settingsOf(app);
  const { APP__CORE__DATABASE_NAME: name = "", APP__CORE__DATABASE_PORT: port } = settings;
  const { DATABASE_APP_PASSWORD = "", DATABASE_MIGRATION_PASSWORD = "" } = settings;
  const drop = {
    postgres: `DROP DATABASE IF EXISTS ${name} WITH (FORCE);\nDROP ROLE IF EXISTS app;\nDROP ROLE IF EXISTS migrations;`,
    mariadb: `DROP DATABASE IF EXISTS ${name};\nDROP USER IF EXISTS app@'%', migrations@'%';`,
  }[engine];
  t.after(() => inServer(asAdministrator(drop)));
  const passwords = { DATABASE_APP_PASSWORD, DATABASE_MIGRATION_PASSWORD };
  await inServer(await readFile(join(app, "database-accounts.sh"), "utf8"), { DATABASE_NAME: name, ...passwords });

  const line = createServer((client) => {
    const real = connect(server.port, "127.0.0.1");
    client.on("error", () => {}).on("close", () => real.destroy());
    real.on("error", () => {}).on("close", () => client.destroy());
    client.pipe(real).pipe(client);
  });
  await once(line.listen(Number(port), "127.0.0.1"), "listening");
  assert.equal((line.address() as AddressInfo).port, Number(port));
  t.after(() => line.close());
}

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
