import { test } from "node:test";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";
import { freePort } from "../shared/free-port.ts";
import { makeApp } from "./app.ts";
import { endsWithItsCaller, ours, outlivesTheApp, sameAnswers } from "./visitor.ts";

test("an app inside Hono answers as our own server, ends with its caller, and leaves Hono running", async (t) => {
  const port = await freePort();
  const { server, link } = makeApp(port);
  const site = new Hono();
  site.get("/page", (c) => c.text("a page"));
  site.post("/close", async (c) => {
    await server.stop();
    return c.text("closed");
  });
  site.all("/*", (c) => server.fetch(c.req.raw, { address: getConnInfo(c).remote.address }));
  const around = serve({ fetch: site.fetch, port, hostname: "127.0.0.1" });
  t.after(() => around.close());
  const place = { port, link };
  await sameAnswers(place, await ours(t, await freePort()));
  await endsWithItsCaller(place);
  await outlivesTheApp(place);
});
