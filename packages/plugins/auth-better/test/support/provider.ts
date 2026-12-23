// The plugin as an app gets it: what was built, by the name of the package.
import assert from "node:assert/strict";
import plugin from "@unpublished/auth-better";

const service = plugin.services?.["core.auth"];
assert.ok(service);
export const provider = service;
