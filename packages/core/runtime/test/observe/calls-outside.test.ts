// What an error says about a server that the code asked in vain, and which line asked it. The servers are real ones.
import assert from "node:assert/strict";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { after, test } from "node:test";
import { errorShower } from "../../src/observe/shown-error.ts";
import { both, through, together, waits, wraps } from "../support/asks-outside.ts";

const show = errorShower({ folder: join(import.meta.dirname, "../support"), plugins: [], holdsSecret: () => false });
/** A place in the file that asks. */
const line = (at: string) => `asks-outside.ts:${at}`;

async function serverWith(answer: (socket: Socket) => void): Promise<string> {
  const server = createServer((socket) => {
    socket.on("error", () => {}).once("data", () => answer(socket));
    after(() => socket.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/ana@example.com`;
}
async function closedPort(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}/ana@example.com`;
}
const shown = async (asked: Promise<unknown>) =>
  asked.then(
    () => assert.fail("It was reached."),
    (error: unknown) => show(error),
  );
const failedAt = (unreached: string, ...at: readonly string[]) => ({ at: "not known", cause: { unreached, at } });

test("(S) a server that was not reached is told by a word of ours, with the line that asked, and without its address", async () => {
  const silent = await serverWith(() => {});
  const cut = await serverWith((socket) => socket.destroy());
  const half = await serverWith((socket) => {
    socket.write("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nana", () => socket.destroy());
  });
  assert.deepEqual(await shown(waits(await closedPort())), failedAt("refused", line("2:24")));
  assert.deepEqual(await shown(waits("http://nobody.invalid/")), failedAt("unknown_name", line("2:24")));
  assert.deepEqual(await shown(waits(cut, { method: "POST", body: "ana" })), failedAt("broken_off", line("2:24")));
  assert.deepEqual(await shown(waits(half)), failedAt("broken_off", line("2:24")));
  assert.deepEqual(await shown(waits(silent, { signal: AbortSignal.timeout(50) })), {
    ...{ unreached: "no_answer", at: [line("2:24")] },
  });
});

test("the line is known without await, for one of several, and behind an error of the app", async () => {
  const closed = await closedPort();
  const other = await serverWith((socket) => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"));
  assert.deepEqual(await shown(through(closed)), failedAt("refused", line("5:34"), line("6:47")));
  assert.deepEqual(await shown(together(closed, waits(other))), failedAt("refused", line("2:24"), line("7:87")));
  const { at, cause } = await shown(wraps(closed));
  assert.deepEqual([at, cause], [[line("12:11")], failedAt("refused", line("2:24"), line("10:18"))]);
});

test("two calls that end by one signal have the same error, so both lines are named", async () => {
  const silent = await serverWith(() => {});
  const [one, other] = both(silent, { signal: AbortSignal.timeout(50) });
  const [{ at }] = await Promise.all([shown(one), shown(other)]);
  assert.deepEqual(at, [line("15:61"), line("15:82")]);
});

test("(S) a code that is not on the list is not shown, nor one that a getter gives, and a circle of causes ends", () => {
  const inside = Object.assign(new Error("x"), { code: "ana@example.com" });
  const getter = Object.defineProperty(new Error("x"), "code", { get: () => "ECONNREFUSED" });
  inside.cause = getter;
  getter.cause = inside;
  assert.doesNotMatch(JSON.stringify(show(inside)), /ana|refused/u);
  assert.equal(show(new DOMException("x", "TimeoutError")).unreached, undefined);
});
