// The smallest app with a route: no schema, no plugin and no database.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pluginApp, program } from "../support/opened-app.ts";

/** Opens the app, follows the link that it writes for its developer, and reports the answer of each address. */
const asking = (addresses: readonly string[]) => `const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const { writeSync } = fs;
  let written = "";
  fs.writeSync = (output, bytes, from) => {
    written += Buffer.from(bytes).subarray(from).toString();
    return writeSync(output, bytes, from);
  };
  syncBuiltinESMExports();
  const app = await createApp({ folder });
  await app.listen();
  const link = new URL(/http:\\S+\\/\\.try\\/\\S+/u.exec(written)[0]);
  const opened = await fetch(link, { redirect: "manual" });
  const cookie = opened.headers.get("set-cookie").split(";", 1)[0];
  for (const address of ${JSON.stringify(addresses)}) {
    const answer = await fetch(new URL(address, link), { headers: { cookie } });
    const body = await answer.text();
    report([answer.status, answer.ok ? body : JSON.parse(body).code]);
  }
  await app.close();`;

test("a route of one line answers in an app without a schema and without a database", async () => {
  const { folder } = await pluginApp({
    plugins: {},
    files: {
      "routes/hello.ts": `import { route } from "@unpublished/sdk";
export const hello = route("GET /hello/:name", { from: "anyone", handle: ({ params }) => \`Hello \${params.name}\` });
export const members = route("GET /members", { handle: () => "never" });
export const reads = route("GET /reads", { from: "anyone", handle: ({ data }) => (data as any)["core.member"].find({}) });
export const circle = route("GET /circle", { from: "anyone", handle() { const one: any = {}; one.self = one; return one; } });`,
    },
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(import.meta.dirname, "../../../../public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  const addresses = ["/hello/Ana", "/hello/%3Cb%3E", "/members", "/reads", "/circle"];
  const { status, stderr, reports } = await program(asking(addresses), folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(reports, [
    [200, "Hello Ana"],
    [200, "Hello <b>"],
    [401, "auth.required"],
    [403, "access.denied"],
    [500, "system.unexpected"],
  ]);
  assert.match(
    stderr,
    /^warning route\.open\n {2}Anybody can call .*: GET \/circle, GET \/hello\/:name, .*\n {2}Where: routes\/hello\.ts$/mu,
  );
  assert.match(
    stderr,
    /The route GET \/reads is open to anybody and asked for records, .*\n {2}Where: routes\/hello\.ts:\d+:\d+\n {2}Fix: add runsAs /u,
  );
  assert.match(stderr, /The route GET \/circle had an error that nobody caught\./u);
});
