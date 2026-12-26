// `routes` and `dev` from the packages as people install them. Each starts a file of its own, which has to be packed too.
// `start` is in create.db-test.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { freePort } from "./shared/free-port.ts";
import { runIn } from "./support/guide.ts";
import { install, packages } from "./support/new-app.ts";
import { Running } from "./support/running.ts";
import { visitor } from "./support/started-desk.ts";

const price = (hour: string) => `import { route } from "@riokulabs/frame";
export const price = route("GET /price", { from: "anyone", limit: "60 per minute", handle: () => "${hour}" });
`;

test("an installed app shows its routes, and dev starts it again with what was saved", async (t) => {
  const above = await mkdtemp(join(tmpdir(), "installed-"));
  t.after(() => rm(above, { recursive: true }));
  const app = join(above, "desk");
  await mkdir(join(app, "routes"), { recursive: true });
  for (const [path, text] of [
    ["package.json", '{ "private": true, "type": "module", "dependencies": { "@riokulabs/frame": "0.0.0" } }'],
    ["app.config.json", '{ "app": "helpdesk", "plugins": [] }'],
    [".env", "APP__CORE__ENVIRONMENT=development\n"],
    ["routes/price.ts", price("90.00")],
  ] as const) {
    await writeFile(join(app, path), text);
  }
  await install(app, await packages(t));
  const { output } = await runIn(app, "npx --no fw-dev resolve && npx --no fw-dev routes");
  assert.match(output, /^GET \/price in routes\/price\.ts/mu);

  const port = await freePort();
  const running = new Running(above, `cd '${app}'\nnpx --no fw-dev dev`, port);
  t.after(() => running.stop());
  const link = await running.shown(/(http:\/\/localhost:\d+\/\.try\/\S+)/u);
  await running.shown(/(is running) at http:/u);
  const guest = await visitor(`http://localhost:${port}`, link);
  assert.equal((await guest.ask("/price")).text, "90.00");
  await writeFile(join(app, "routes/price.ts"), price("95.00"));
  await running.shown(/is (running again)/u);
  assert.equal((await guest.ask("/price")).text, "95.00");
  await running.stop();
});
