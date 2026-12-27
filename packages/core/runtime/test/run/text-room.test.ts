// Long texts take room in memory until their answer is sent. If that were not given back, the server would refuse everybody after
// some days.
import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { test } from "node:test";
import { getHeapStatistics } from "node:v8";
import { roomForTexts, standIn, withPlace } from "@unpublished/database";
import { makeServer } from "@unpublished/http";
import { asStranger } from "../../src/run/queues.ts";

/** Two such questions at once are more than one line may hold: half of the room, in which each byte counts six times. */
const bytes = Math.ceil((getHeapStatistics().heap_size_limit / 2 / 6) * 0.3);
const notUsed = () => assert.fail("Nobody asks for this.");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

test("S-050 the memory for long texts is free again after an answer, an error, a caller who leaves, and a job that fails", {
  timeout: 20_000,
}, async (t) => {
  const port = await freePort();
  let begun = Promise.withResolvers<void>();
  const server = makeServer<string>({
    core: { host: "127.0.0.1", port, workspaces: "one", allowOrigins: [], workspaceHeader: false, bodyLimit: 1000 },
    inDevelopment: false,
    signInCookies: ["s"],
    whoAsks: async () => ({ kind: "user", user: "ada" }),
    find: async () => ({ id: "acme" }),
    memberOf: async (user) => user,
    contextOf: () => ({
      ...{ settings: { get: notUsed }, use: notUsed, run: notUsed, find: notUsed, history: notUsed },
      actions: { catalog: [], checkInput: notUsed, riskOf: notUsed },
      described: { actions: [], collections: [], settings: {} },
      failureOf: () => undefined,
    }),
    edges: [
      {
        ...{ key: "texts", answers: ["/api/texts"] },
        async answer(_, { path: [how], signal }) {
          if (!roomForTexts(bytes)) {
            return { status: 503 };
          }
          begun.resolve();
          if (how === "breaks") {
            throw new Error("The code failed.");
          }
          if (how === "waits") {
            await once(signal, "abort");
          }
          // More than a connection takes at once.
          return { status: 200, body: "a".repeat(8_000_000) };
        },
      },
    ],
    report() {},
    around: (request, run) => asStranger(run, request),
  });
  t.after(() => server.stop("now"));
  assert.equal(await server.listen(), undefined);
  server.running();
  const ask = async (how: string) => {
    begun = Promise.withResolvers();
    const asking = get({
      port,
      host: "127.0.0.1",
      path: `/api/texts/${how}`,
      agent: false,
      headers: { Cookie: "s=ada" },
    }).on("error", () => {});
    return {
      asking,
      statusOf: async () => ((await once(asking, "response")) as [{ statusCode: number }])[0].statusCode,
    };
  };
  for (let round = 0; round < 3; round += 1) {
    const waiting = await ask("waits");
    await begun.promise;
    assert.equal(await (await ask("answers")).statusOf(), 503, "there is room for one only");
    waiting.asking.destroy();
    await untilFree();
    assert.equal(await (await ask("breaks")).statusOf(), 500);
    await untilFree();
    // It reads the beginning of the answer, and leaves.
    const slow = await ask("answers");
    assert.equal(await slow.statusOf(), 200);
    slow.asking.destroy();
    await untilFree();
  }

  const job = () =>
    withPlace(async () => {
      standIn("acme", { asJob: true });
      assert.ok(roomForTexts(bytes), "there is room for a job");
      throw new Error("The job failed.");
    });
  for (let tries = 0; tries < 3; tries += 1) {
    await assert.rejects(job, { message: "The job failed." });
  }

  /** The server hears a little later that somebody has left. */
  async function untilFree() {
    const end = Date.now() + 5000;
    for (let status = 0; status !== 200; ) {
      assert.ok(Date.now() < end, "the memory is not free again");
      const next = await ask("answers");
      status = await next.statusOf();
      next.asking.destroy();
    }
  }
});
