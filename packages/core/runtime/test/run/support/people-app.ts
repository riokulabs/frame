// An app with a plugin made up here, with which people sign up and in. It is also an edge, so that a request can show who
// it came from.
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { appWith, example, migrated } from "../../support/example-app.ts";

/** As the plugin saves a password. */
export const hashOf = (password: string) => createHash("sha256").update(password).digest("hex");

const people = (start = "") => `import { createHash, randomBytes } from "node:crypto";
const hashOf = (password) => createHash("sha256").update(password).digest("hex");
async function enter(store, user) {
  const secret = randomBytes(32).toString("base64url");
  await store.makeSignIn(user, secret);
  return secret;
}
const service = {
  async signUp(ctx, { store, address, password }) {
    if (await store.userByAddress(address)) return undefined;
    const user = await store.makeUser(address);
    await store.setPassword(user, hashOf(password));
    return enter(store, user);
  },
  async signIn(ctx, { store, address, password }) {
    const found = await store.userByAddress(address);
    return found?.passwordHash === hashOf(password) ? enter(store, found.id) : undefined;
  },
  async hash(ctx, { password }) {
    return hashOf(password);
  },
};
async function answer(ctx) {
  const outcome = await ctx.run("ticket.create", { name: "Door" });
  return outcome.ok ? { status: 201, headers: { "Content-Type": "application/json" }, body: "{}" } : ctx.failed(outcome);
}
export default { key: "people", provides: { "core.auth": "1.0.0" }, services: { "core.auth": service }, answer, ${start} };`;

export const chosen = { app: "helpdesk", plugins: ["people"], providers: { "core.auth": "people" } };
const roles = `import { allow, defineRole } from "@unpublished/sdk";
  export const agent = defineRole("agent", { grants: [allow("ticket.create")] });`;
export async function appOf(config: object = chosen, start?: string, more: Readonly<Record<string, string>> = {}) {
  const app = await appWith({
    ...example,
    "app.config.json": config,
    "package.json": { type: "module", version: "2027.1.3" },
    "access/roles.ts": roles,
    ...more,
    "node_modules/people/package.json": { type: "module", version: "1.0.0" },
    "node_modules/people/plugin.manifest.json": {
      ...{ format: 1, framework: "~0.0.0", key: "people", module: "./index.js" },
      ...{ provides: { "core.auth": "1.0.0" }, answers: ["/api/door"] },
    },
    "node_modules/people/index.js": people(start),
  });
  mkdirSync(join(app, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../../../public/sdk"), join(app, "node_modules/@unpublished/sdk"));
  return migrated(app);
}
