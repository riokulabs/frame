// A stop and an answer that is on its way (RFC 36 rule 37). It is larger than what the system holds for a connection.
import assert from "node:assert/strict";
import { once } from "node:events";
import { get, type IncomingMessage } from "node:http";
import { type TestContext, test } from "node:test";
import { setTimeout as after } from "node:timers/promises";
import { context, ping, running } from "../support/app.ts";

const inTime = { timeout: 10_000 };
const long = 60_000;
const size = 20_000_000;
const large = ping(async () => ({ status: 200, body: Buffer.alloc(size, "a") }));

/** The answer has begun, and nobody reads on. */
async function halfRead(t: TestContext, limits: object) {
  const app = await running(t, {
    ...{ edges: [large], contextOf: () => ({ ...context, run: () => assert.fail() }) },
    limits: { closeDoor: 0, breakOff: long, afterError: long, ...limits },
  });
  const [answer]: IncomingMessage[] = await once(
    get({ host: "127.0.0.1", port: app.port, path: "/w/acme/api/ping", headers: { Cookie: "s=ada" }, agent: false }),
    "response",
  );
  assert.ok(answer);
  /** Reads the rest, and gives how much came in all. */
  const rest = async () => {
    let length = 0;
    try {
      for await (const part of answer) {
        length += part.length;
      }
    } catch {}
    return length;
  };
  return { ...app, rest };
}

const cases: Readonly<Record<string, [how: "asked" | "failed", limits: object]>> = {
  "when the door closes": ["asked", {}],
  "after an error": ["failed", {}],
  "when the rest is broken off": ["asked", { breakOff: 10, lastBytes: 5_000 }],
};
for (const [name, [how, limits]] of Object.entries(cases)) {
  test(`RFC 36 rules 37 to 39: no answer that is on its way is cut ${name}`, inTime, async (t) => {
    const { server, port, rest, reports } = await halfRead(t, limits);
    const stopped = server.stop(how);
    await after(50);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/.ready`));
    assert.equal(await rest(), size);
    await stopped;
    assert.deepEqual(
      reports.map(({ event }) => event),
      ["request.answered"],
    );
  });
}

test(
  "RFC 36 rule 37: a caller who does not read holds the stop no longer than until it breaks off",
  inTime,
  async (t) => {
    const { server, rest } = await halfRead(t, { breakOff: 100, lastBytes: 100 });
    await server.stop();
    assert.ok((await rest()) < size);
  },
);
