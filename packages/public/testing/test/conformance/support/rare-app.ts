// An app for the rare values, and two setups that are the same server.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { folderWith, temporary } from "../../support/folder.ts";
import { setup } from "../../support/relay.ts";

const file = join(temporary, "both.json");
writeFileSync(file, JSON.stringify([setup, setup]));
process.env["APP_TEST_SETUPS_FILE"] = file;

export const field = (name: string, type: string, more: object = {}) => ({
  ...{ id: `fld_${name.toLowerCase()}`, name, type, required: false, personal: false, ...more },
});
export const schema = (name: string, fields: readonly object[]) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", fields },
});
export const appWith = (files: Readonly<Record<string, object | string>>) =>
  folderWith({ "package.json": { type: "module" }, "app.config.json": { app: "helpdesk", plugins: [] }, ...files });
