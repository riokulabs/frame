// The warning about actions that nobody can use, because no role allows them (RFC 22 rule 38).
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const action = (name: string, more: string) =>
  `export const ${name} = { kind: "action", name: "ticket.${name}", summary: "x", input: {}, output: {}, run() {}, ${more} };`;
const actions = {
  "actions/desk/reply.js": action("reply", 'risk: "low"'),
  "actions/burn.js": action("burn", 'risk: "forbidden"'),
  // Its action is named with its address, in a warning of its own.
  "routes/shut.js": `import { route } from "@unpublished/contracts";
    export const shut = route("POST /shut", { writes: ["ticket"], action: "ticket.shut", handle: () => {} });`,
};
const pluginThatMay = (...grants: unknown[]) => ({
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["mail"] },
    mayUse: { mail: grants },
  },
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/plugin.manifest.json": {
    ...{ format: 1, key: "mail", module: "./index.js" },
    runsAs: { role: "mail.system", grants },
  },
  "node_modules/mail/index.js": 'export default { key: "mail" };',
});

async function folderWith(files: Readonly<Record<string, unknown>>, ...grants: string[]): Promise<string> {
  const roles = `import { allow, defineRole } from "@unpublished/contracts";
    export const agent = defineRole("agent", { grants: [${grants.join(", ")}] });`;
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" }, ...actions, ...files },
    ...(grants.length > 0 && { "access/roles.js": roles }),
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  return folder;
}
function unusedOf(prepared: Awaited<ReturnType<typeof prepareApp>>) {
  assert.ok(prepared.ok, JSON.stringify(prepared));
  return prepared.value.warnings.filter(({ code }) => code === "access.unused_action");
}
/** What the check says about them, in an app with these grants in its one role. Without any, it has no role at all. */
const unusedIn = async (files: Readonly<Record<string, unknown>>, ...grants: string[]) =>
  unusedOf(await prepareApp(await folderWith(files, ...grants), {}, { outside: false }));

test("steps and actions in code that no role allows are named in one warning with their files, and the app is right", async () => {
  assert.deepEqual(await unusedIn({}), [
    {
      code: "access.unused_action",
      message:
        "No role allows these actions, so nobody can use them: ticket.close, ticket.reopen, ticket.reply, ticket.wait.",
      where: ["schema/ticket.json", "actions/desk/reply.js"],
      fix: 'give a role a grant for each, such as allow("ticket.close"), or remove it.',
    },
  ]);
});

test("what a role allows is not named, whoever has the role and under whatever condition", async () => {
  const some = ['allow("ticket.close")', 'allow("ticket.reply")'];
  const own = 'allow("ticket.wait", { where: ({ record, principal }) => record.createdBy.eq(principal.member) })';
  const named = async (files: object, ...grants: string[]) =>
    (await unusedIn({ ...files }, ...grants)).map(({ message }) => message.split(": ")[1]);
  assert.deepEqual(await named({}, ...some, own), ["ticket.reopen."]);
  // The role in `runsAs` is for what the action does, and not for who may start it.
  const sweep = { "actions/sweep.js": action("sweep", 'risk: "low", runsAs: "agent"') };
  assert.deepEqual(await named(sweep, ...some, own), ["ticket.reopen, ticket.sweep."]);
  assert.deepEqual(await named(pluginThatMay("ticket.reopen"), ...some, own), []);
});

test("S-057.4 no name of an action or a file is shown that is a secret of the app", async () => {
  const folder = await migrated(await folderWith({}));
  const environment = { ...address, APP__CORE__DATABASE_PASSWORD: "env:DB_PASSWORD", DB_PASSWORD: "reply" };
  const unused = unusedOf(await prepareApp(folder, environment));
  assert.deepEqual(unused, [
    {
      code: "access.unused_action",
      message: "The text of the problem is left out, because it contains a secret.",
      where: ["schema/ticket.json"],
      fix: "take the secret out of the name of the action or of its file. Then the problem is shown.",
    },
  ]);
});
