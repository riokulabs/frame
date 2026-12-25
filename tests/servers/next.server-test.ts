// Next.js is built and started as for a customer, in a folder of its own, because it writes into it.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { freePort } from "../shared/free-port.ts";
import { endsWithItsCaller, ours, outlivesTheApp, sameAnswers } from "./visitor.ts";

const here = import.meta.dirname;
const next = join(here, "node_modules/next/dist/bin/next");
const files = {
  "package.json": '{ "type": "module" }',
  // The packages of this repository are links, which Next.js always takes into its bundle.
  "next.config.js": `export default { turbopack: { root: ${JSON.stringify(join(here, "../.."))} } };`,
  "app/layout.js": "export default ({ children }) => children;",
  "app/page/route.js": 'export const GET = () => new Response("a page");',
  "app/link/route.js": `import { app } from "../../one-app.js";
    export const GET = () => new Response(app().link);
    export const dynamic = "force-dynamic";`,
  "app/close/route.js": `import { app } from "../../one-app.js";
    export async function POST() { await app().server.stop(); return new Response("closed"); }`,
  // Next.js can load a file once for each route, so the one app stands where all of them find it.
  "one-app.js": `import { makeApp } from "./app.js";
    export const app = () => (globalThis.oneApp ??= makeApp(Number(process.env.PORT)));`,
  "app/[...path]/route.js": `import { app } from "../../one-app.js";
    const answer = (request) => app().server.fetch(request, { address: request.headers.get("x-real-ip") });
    export { answer as GET, answer as HEAD, answer as POST, answer as PUT, answer as PATCH, answer as DELETE };`,
};

/** Its port. */
async function started(t: TestContext): Promise<number> {
  const folder = await mkdtemp(join(here, "node_modules/.site-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, file)), { recursive: true });
    await writeFile(join(folder, file), content);
  }
  // Next.js compiles no TypeScript below node_modules.
  await writeFile(join(folder, "app.js"), stripTypeScriptTypes(await readFile(join(here, "app.ts"), "utf8")));
  const port = await freePort();
  // Otherwise it sends its maker how it is used.
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", PORT: `${port}`, NODE_ENV: "production" as const };
  const built = spawnSync(process.execPath, [next, "build"], { cwd: folder, env, encoding: "utf8" });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const site = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1"], { cwd: folder, env });
  t.after(() => site.kill());
  const failure = text(site.stderr);
  for await (const line of site.stdout.setEncoding("utf8")) {
    if (line.includes("Ready")) {
      site.stdout.resume();
      return port;
    }
  }
  return assert.fail(await failure);
}

test("an app inside Next.js answers as our own server, ends with its caller, and leaves Next.js running", async (t) => {
  const port = await started(t);
  const link = await (await fetch(`http://127.0.0.1:${port}/link`)).text();
  const ownHeaders = ["vary", "content-length"];
  const place = { port, link, byProxy: { "x-real-ip": "127.0.0.1" }, ownHeaders };
  await sameAnswers(place, await ours(t, await freePort()));
  await endsWithItsCaller(place);
  await outlivesTheApp(place);
});
