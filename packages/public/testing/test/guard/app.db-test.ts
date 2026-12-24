// The network is closed before the code of an app is loaded, and the database stays (RFC 33 rules 17 and 18).
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";

test("(S) an action that kept net.connect while it was loaded reaches nothing, and each app its database", async (t) => {
  let reached = 0;
  const server = createServer((socket) => {
    reached += 1;
    socket.destroy();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const folder = await folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "weather", plugins: [] },
    "schema/day.json": {
      ...{ format: 1, id: "col_day", name: "day", plural: "days", scope: "workspace" },
      fields: [{ id: "fld_sky", name: "sky", type: "string", required: true, personal: false }],
    },
    "actions/ask.ts": `import { once } from "node:events"; import { connect } from "node:net";
      import { defineAction, text } from "@unpublished/sdk";
      const kept = connect;
      const [early] = await once(kept(${port}, "127.0.0.1"), "error");
      export const ask = defineAction("day.ask", { summary: "Asks another server", risk: "low",
        input: {}, output: { said: text({ required: true }) },
        async run() {
          const [late] = await once(kept(${port}, "127.0.0.1"), "error");
          const { cause } = await fetch("http://127.0.0.1:${port}").catch((error) => error);
          return { said: [early.code, late.code, cause.code].join() };
        } });`,
  });
  const apps = [await testApp(folder), await testApp(folder)];
  for (const app of apps) {
    const { system } = await app.workspace();
    assert.deepEqual(await system.run("day.ask", {}), { said: Array(3).fill("test.outside_call").join() });
    assert.equal((await system.tryRun("day.create", { sky: "blue" })).ok, true);
  }
  assert.equal(reached, 0);
});
