import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { openTelemetry } from "@unpublished/frame-telemetry";

async function serverWith(t: TestContext, answer: RequestListener): Promise<string> {
  const server = createServer(answer);
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const secret = (text: string) => ({ reveal: () => text });

test("(S) the key goes to no other host if the collector leads there, and nothing of it is printed", async (t) => {
  const reached: string[] = [];
  const other = await serverWith(t, (_, response) => {
    reached.push("other");
    response.end();
  });
  const collector = await serverWith(t, (incoming, response) => {
    reached.push(`${incoming.headers["api-key"]}, ${incoming.headers["content-type"]}`);
    response.writeHead(307, { location: `${other}/v1/metrics` }).end("the-key");
  });
  const printed: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    t.mock.method(stream, "write", (...given: Parameters<typeof write>) => {
      printed.push(String(given[0]));
      return write(...given);
    });
  }
  const kind = { kind: "histogram", unit: "s", description: "A test", steps: [1], mostLabels: 1 } as const;
  const telemetry = openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    numbers: {
      target: { url: secret(`${collector}/v1/metrics`), headers: { "api-key": secret("the-key") } },
      kinds: { "http.server.request.duration": kind },
    },
  });
  telemetry.number("http.server.request.duration", 0.2, {});
  await telemetry.close(5_000);
  assert.deepEqual(reached, ["the-key, application/x-protobuf"]);
  assert.equal(printed.join("").includes("the-key"), false);
});
