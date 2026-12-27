// Long texts take room in memory until their answer is sent. If that were not given back, the server would refuse everybody after
// some days.
import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { test } from "node:test";
import { getHeapStatistics } from "node:v8";
import { holdAnswer, leavePage, roomForTexts, standIn, withPlace } from "@unpublished/database";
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

test("S-050 the memory for long texts is free once a request, its answer or a job is over, and not before", {
  timeout: 20_000,
}, async (t) => {
  const port = await freePort();
  let begun = Promise.withResolvers<void>();
  let goOn = Promise.withResolvers<void>();
  let left = Promise.withResolvers<void>();
  const answerOf = async (how: string | undefined) => {
    if (!roomForTexts(bytes)) {
      return { status: 503, headers: {} };
    }
    begun.resolve();
    if (how === "breaks") {
      throw new Error("The code failed.");
    }
    if (how === "waits") {
      await goOn.promise;
    }
    if (how === "hangs") {
      await new Promise(() => {});
    }
    // More than a connection takes at once.
    return { status: 200, headers: {}, body: "a".repeat(8_000_000) };
  };
  const server = makeServer<string>({
    core: { host: "127.0.0.1", port, workspaces: "one", allowOrigins: [], workspaceHeader: false, bodyLimit: 1000 },
    inDevelopment: false,
    signInCookies: [],
    whoAsks: async () => ({ kind: "nobody", code: "auth.required" }),
    find: async () => ({ id: "acme" }),
    memberOf: async (user) => user,
    contextOf: notUsed,
    edges: [],
    findRoute: (_, [how]) => ({
      name: "GET /:how",
      isOpen: true,
      begin: () => ({
        memberOf: async (user) => user,
        answer: () => answerOf(how),
        failed() {},
        end: (why) => why === "left" && left.resolve(),
      }),
    }),
    report() {},
    around: (request, run) => asStranger(run, request),
    limits: { answer: 1000 },
  });
  t.after(() => server.stop("now"));
  assert.equal(await server.listen(), undefined);
  server.running();
  const ask = (how: string) => {
    begun = Promise.withResolvers();
    const asking = get({ port, host: "127.0.0.1", path: `/${how}`, agent: false }).on("error", () => {});
    const status = once(asking, "response").then(([{ statusCode }]) => statusCode as number);
    status.catch(() => {}); // Of one that leaves.
    return { status, leave: () => asking.destroy() };
  };
  /** The server hears a little later that somebody has left. */
  const untilFree = async () => {
    const end = Date.now() + 5000;
    for (let status = 0; status !== 200; ) {
      assert.ok(Date.now() < end, "the memory is not free again");
      const next = ask("answers");
      status = await next.status;
      next.leave();
    }
  };
  const isFull = async (why: string) => assert.equal(await ask("answers").status, 503, why);

  for (let round = 0; round < 3; round += 1) {
    [goOn, left] = [Promise.withResolvers(), Promise.withResolvers()];
    const leaving = ask("waits");
    await begun.promise;
    await isFull("there is room for one only");
    leaving.leave();
    await left.promise;
    await isFull("the code still has the texts of whoever has left");
    goOn.resolve();
    await untilFree();
    assert.equal(await ask("breaks").status, 500);
    await untilFree();
    // It reads the beginning of the answer, and leaves.
    const slow = ask("answers");
    assert.equal(await slow.status, 200);
    slow.leave();
    await untilFree();
  }
  assert.equal(await ask("hangs").status, 503, "it is broken off after its time");
  await untilFree();

  const job = () =>
    withPlace(async () => {
      standIn("acme", { asJob: true });
      assert.ok(roomForTexts(bytes), "there is room for a job");
      throw new Error("The job failed.");
    });
  for (let tries = 0; tries < 3; tries += 1) {
    await assert.rejects(job, { message: "The job failed." });
  }
});

test("S-050 a loop that goes on after the time of its request takes no memory again", async () => {
  const loop = {};
  const over = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const late = withPlace(async () => {
    standIn("acme");
    assert.ok(roomForTexts(bytes) && roomForTexts(200_000, loop));
    await goOn.promise;
    leavePage(loop);
  }, over.promise);
  over.resolve();
  goOn.resolve();
  await late;
  const next = withPlace(() => {
    standIn("acme");
    return roomForTexts(bytes);
  });
  assert.equal(next, true);
});

test("(S) S-050 a company with large answers that it reads slowly does not keep another one from its long texts", async () => {
  const half = getHeapStatistics().heap_size_limit / 2 / 2;
  const { promise: closed, resolve: close } = Promise.withResolvers<void>();
  const inLine = <T>(line: string, work: () => T) =>
    withPlace(() => {
      standIn(line);
      return work();
    });
  for (let answers = 0; answers < 5; answers += 1) {
    inLine("acme", () => holdAnswer(half * 0.6, closed));
  }
  assert.equal(
    inLine("acme", () => roomForTexts(200_000)),
    false,
  );
  assert.equal(
    inLine("birch", () => roomForTexts(Math.floor(half / 6))),
    true,
  );
  close();
});
