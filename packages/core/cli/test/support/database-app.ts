// An app and a database of its own, on the server that the tests were given, and what stands between the two.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import {
  type DatabaseOptions,
  expand,
  finishMigration,
  makeTestDatabase,
  planMigration,
  readHistory,
} from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";
import { folderWith, runBeside } from "./program.ts";

interface Server extends Pick<DatabaseOptions, "engine" | "host" | "user"> {
  readonly port: number;
  readonly password: string;
}
const { TEST_DATABASE: one, APP_TEST_SETUPS_FILE: list } = process.env;
/** A test that runs once gets a list of both servers, and takes the first one. */
const [server = assert.fail("Run this test with: node --run test:db")]: readonly Server[] =
  one !== undefined ? [JSON.parse(one)] : list !== undefined ? JSON.parse(readFileSync(list, "utf8")) : [];
export const { engine, host, port, user, password } = server;
export const setup = { engine, host, port, user, tls: false, password: { reveal: () => password } } as const;

export const files = {
  "package.json": { version: "2027.1.3" },
  "app.config.json": { app: "helpdesk", plugins: ["survey"] },
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": { format: 1, framework: "~0.0.0", key: "survey", module: "./index.js" },
  "schema/customer.json": {
    ...{ format: 1, id: "col_customer", name: "customer", plural: "customers", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", personal: true }],
  },
};
type Step = "resolve" | "migrate" | "expand";

/** An app and an empty database, with what was done to them by then. */
export async function appAfter(t: TestContext, ...steps: readonly Step[]) {
  const app = folderWith(t, files);
  writeFileSync(
    join(app, "node_modules/survey/index.js"),
    `export default { key: "survey", start() { console.log("survey started"); } };`,
  );
  const { name, remove, send } = await makeTestDatabase({
    ...setup,
    name: { postgres: "postgres", mariadb: "mysql" }[engine],
  });
  t.after(remove);
  if (steps.includes("resolve")) {
    assert.ok((await lockApp(app)).ok);
  }
  let file = "";
  if (steps.includes("migrate")) {
    const read = await readModel(app);
    assert.ok(read.ok && (await planMigration(app, read.value.model, read.value.packages)).ok);
    const finished = await finishMigration(app, { slug: "first" });
    assert.ok(finished.ok && finished.file !== undefined);
    file = finished.file;
  }
  if (steps.includes("expand")) {
    const read = await readHistory(app);
    assert.ok(read.ok && (await expand({ database: { ...setup, name }, history: read.history })).ok);
  }
  return { app, name, file, send };
}

/** Before what the program sent goes on to the server. `cut` closes each connection, and `cutThis` the one it came over. */
type Before = (sent: string, cut: () => void, cutThis: () => void) => Promise<void> | void;

/** Between the program and the server. `answered` may change what the server said. */
export async function line(t: TestContext, before: Before = () => {}, answered: (said: Buffer) => void = () => {}) {
  const open = new Set<Socket>();
  const cut = () => {
    for (const socket of open) {
      socket.destroy();
    }
  };
  const between = createServer((client) => {
    const real = connect(port, host);
    for (const [one, other] of [
      [client, real],
      [real, client],
    ] as const) {
      open.add(one);
      one
        .on("error", () => {})
        .on("close", () => {
          open.delete(one);
          other.destroy();
        });
    }
    real.on("data", answered);
    real.pipe(client);
    client.on("data", async (sent) => {
      client.pause();
      await before(sent.toString("latin1"), cut, () => client.destroy());
      if (!real.destroyed) {
        real.write(sent);
      }
      client.resume();
    });
  });
  await once(between.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    between.close();
    cut();
  });
  return { port: (between.address() as AddressInfo).port, cut };
}

/** When a connection opens, the server says its number. A program that shares connections says one of its own there. */
export function otherNumber(said: Buffer): void {
  if (engine === "postgres") {
    const at = said.indexOf(Buffer.from([0x4b, 0, 0, 0, 12]));
    if (at !== -1) {
      said.writeInt32BE(said.readInt32BE(at + 5) + 1, at + 5);
    }
  } else if (said[3] === 0 && said[4] === 10) {
    const at = said.indexOf(0, 5) + 1; // Behind the version.
    said.writeUInt32LE(said.readUInt32LE(at) + 1, at);
  }
}

export const addressOf = (name: string, at = port): Record<string, string> => ({
  ...{ APP__CORE__DATABASE_ENGINE: engine, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_NAME: name },
  ...{ APP__CORE__DATABASE_PORT: String(at), APP__CORE__DATABASE_USER: user, APP__CORE__DATABASE_TLS: "false" },
  ...{ APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD", DB_PASSWORD: password },
});

/** Gives an app that has one company many, with the command for it, and what a command of it needs from then on. */
export async function switchedToMany(t: TestContext, app: string, name: string) {
  const { name: control } = await appAfter(t);
  const many = { APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: control };
  const { status, stdout } = await runBeside(app, ["migrate", "expand"], { ...addressOf(name), ...many });
  assert.equal(status, 0, stdout);
  return { control, many };
}
