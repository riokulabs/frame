// Apps in folders of their own, and the schema files of the example app (RFC 1), as short as they can be.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { finishMigration, planMigration } from "@unpublished/database";
import { lockApp } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";

const temporary = realpathSync(mkdtempSync(join(tmpdir(), "runtime-")));
process.on("exit", () => rmSync(temporary, { recursive: true, force: true }));

/** `files` by their path in the app. What is no text is written as JSON. An app that can be locked is locked. */
export async function appWith(files: Readonly<Record<string, unknown>>): Promise<string> {
  const app = mkdtempSync(join(temporary, "app-"));
  for (const [file, content] of Object.entries(files)) {
    const path = join(app, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  }
  await lockApp(app);
  return app;
}

/** Where its database would be, on the computer of a developer. Nothing here ever asks one. */
export const address = {
  APP__CORE__ENVIRONMENT: "development",
  ...{ APP__CORE__DATABASE_ENGINE: "postgres", APP__CORE__DATABASE_HOST: "db.internal" },
  ...{ APP__CORE__DATABASE_NAME: "helpdesk", APP__CORE__DATABASE_USER: "helpdesk_app" },
};
/** On a server, where nothing is missing and nothing is unsafe (RFC 31 rules 6 and 7, RFC 47 rule 3). */
export const production = {
  ...{ APP__CORE__HOST: "127.0.0.1", APP__CORE__PUBLIC_URL: "https://desk.example.com" },
  ...{ APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: "a key for these tests alone, long" },
};
/** Where no server is. So a start of an app gets that far, and ends with `database.unavailable`. */
export const noServer = { ...address, APP__CORE__DATABASE_HOST: "127.0.0.1", APP__CORE__DATABASE_PORT: "1" };
/** Code that runs before an app. It ends the process as soon as the app says that it waits, as a signal would. */
export const stopWhenItWaits = `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
  const { writeSync } = fs;
  fs.writeSync = (output, ...given) => {
    const written = writeSync(output, ...given);
    if (String(given[0]).startsWith("waiting ")) { process.emit("SIGTERM"); }
    return written;
  };
  syncBuiltinESMExports();`;
/** What an app in production wrote: first the entry that it listens, here without its time, and then the rest. */
export function listening(stdout: string) {
  const end = stdout.indexOf("\n") + 1;
  const { time: _, ...entry } = JSON.parse(stdout.slice(0, end));
  return { entry, rest: stdout.slice(end) };
}
/** Gives the app a finished migration, unless its model has a mistake. With `address` it can then be started. */
export async function migrated(app: string, slug = "first"): Promise<string> {
  const read = await readModel(app);
  if (read.ok) {
    await planMigration(app, read.value.model, read.value.packages);
    await finishMigration(app, { slug });
  }
  return app;
}

const collection = (
  name: string,
  fields: readonly { name: string; personal?: boolean | undefined }[],
  more: object = {},
) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: fields.map((field) => ({ id: `fld_${name}_${field.name}`, personal: false, ...field })),
  ...more,
});
const named = { name: "name", type: "string", required: true };
const relation = (target: string) => ({ name: target, type: "relation", target });
const status = {
  ...{ name: "status", type: "state", initial: "open" },
  states: [
    { id: "st_open", name: "open", category: "active" },
    { id: "st_waiting", name: "waiting", category: "waiting" },
    { id: "st_closed", name: "closed", category: "done" },
  ],
  transitions: [
    { action: "wait", from: ["open"], to: "waiting" },
    { action: "close", from: ["open", "waiting"], to: "closed" },
    { action: "reopen", from: ["waiting", "closed"], to: "open" },
  ],
};

/** An app without plugins. One field does not say whether it is personal, which gives a warning. */
export const example = {
  "app.config.json": { app: "helpdesk", plugins: [] },
  "schema/customer.json": collection("customer", [{ ...named, personal: true }]),
  "schema/message.json": collection("message", [{ ...relation("ticket"), personal: undefined }], {
    mode: "append-only",
  }),
  "schema/sales/team.json": collection("team", [named]),
  "schema/ticket.json": collection("ticket", [named, relation("customer"), relation("team"), status]),
};
