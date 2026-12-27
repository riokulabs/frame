// The proxy that other tests put in front of an app. It uses no database, but only `test:db` may start a container.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { request } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import { type ProxyOptions, startProxy } from "../scripts/check/proxy/proxy.ts";

const folder = mkdtempSync(join(tmpdir(), "proxy-"));
after(() => rmSync(folder, { recursive: true }));

function settingsWith(name: string, text: string): string {
  const file = join(folder, name);
  writeFileSync(file, text);
  return file;
}

/** An app that says its name and which host was asked for. */
async function appCalled(t: TestContext, name: string): Promise<number> {
  const server = createServer((asked, answer) => answer.end(`${name} for ${asked.headers.host}`));
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

const siteFor = (appPort: number) => `desk.example.com {\n  reverse_proxy 127.0.0.1:${appPort}\n}\n`;

async function inFront(t: TestContext, name: string, options: ProxyOptions = {}) {
  const proxy = await startProxy(settingsWith(name, siteFor(await appCalled(t, name))), options);
  t.after(proxy.stop);
  return proxy;
}

/** The certificate is checked, and has to be for this name. */
async function get(port: number, ca: string): Promise<string> {
  const asked = request({
    ...{ host: "127.0.0.1", port, ca, servername: "desk.example.com", agent: false },
    headers: { host: "desk.example.com" },
  });
  asked.end();
  const [answer]: IncomingMessage[] = await once(asked, "response");
  return (await answer?.setEncoding("utf8").toArray())?.join("") ?? "";
}

test("a request with https reaches the app, and only the root of this proxy proves it", async (t) => {
  // Two at once: each has its own port, app and root.
  const [one, other] = await Promise.all([inFront(t, "one"), inFront(t, "other")]);
  assert.equal(await get(one.port, one.root), "one for desk.example.com");
  assert.equal(await get(other.port, other.root), "other for desk.example.com");
  await assert.rejects(get(one.port, other.root), {
    code: /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_SIGNATURE_FAILURE)$/,
  });
});
