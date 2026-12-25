import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { freePort } from "../shared/free-port.ts";
import { makeApp } from "./app.ts";
import { ask, endsWithItsCaller, ours, outlivesTheApp, sameAnswers, signedIn } from "./visitor.ts";

test("an app inside Express answers as our own server, ends with its caller, and leaves Express running", async (t) => {
  const port = await freePort();
  const { server, link } = makeApp(port);
  const site = express();
  site.get("/page", (_, response) => void response.send("a page"));
  site.post("/close", async (_, response) => {
    await server.stop();
    response.send("closed");
  });
  site.use("/api/app/parsed", express.json());
  site.use("/api", server.listener); // Express takes "/api" off, and the app still sees the whole address.
  site.use(server.listener);
  site.post("/form", express.json(), (request, response) => void response.send(request.body));
  const around = site.listen(port, "127.0.0.1");
  await once(around, "listening");
  t.after(() => around.close());
  const place = { port, link, ownHeaders: ["x-powered-by"] };
  await sameAnswers(place, await ours(t, await freePort()));

  // An address that the app does not have is for the next handler, with its body unread.
  const { headers } = await signedIn(place);
  const form = { method: "POST", headers, body: '{"a":1}' };
  assert.equal((await ask(place, { ...form, path: "/form" })).body, '{"a":1}');
  // A body that somebody has read before is a mistake of the program, and the answer comes at once.
  assert.equal((await ask(place, { ...form, path: "/api/app/parsed" })).status, 500);

  await endsWithItsCaller(place);
  await outlivesTheApp(place);
});
