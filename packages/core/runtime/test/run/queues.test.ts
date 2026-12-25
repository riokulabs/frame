// What a server remembers of a token, by what the database says of it.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { type KnownCallers, knownCallers } from "@unpublished/control-plane";
import { asStranger, enterQueue } from "../../src/run/queues.ts";
import { inRequest } from "../../src/run/request-context.ts";
import { byToken } from "../../src/run/serve.ts";

const workspaceId = "019b0000-0000-7000-8000-00000000000a";
// Made with a key of 32 times 7: a change of how a token is written shows here.
const tokenKey = new Uint8Array(32).fill(7);
const front = Buffer.concat([
  Buffer.alloc(16, 1),
  Buffer.from(workspaceId.replaceAll("-", ""), "hex"),
  Buffer.alloc(32, 2),
]);
const seal = createHmac("sha256", tokenKey).update(front).digest().subarray(0, 16);
const sealed = `fwt_${Buffer.concat([front, seal]).toString("base64url")}`;

/** What the server hears of this token, and in which workspace it stood. */
async function heardOf(bearer: string, answer: () => Promise<unknown>) {
  const seen: unknown[] = [];
  const known: KnownCallers = {
    enter: async ({ workspaceId: at, seal: by }) => ({ queue: at, done: (heard) => seen.push([at, by, heard]) }),
  };
  const whoAsks = byToken({ tokens: { whoAsks: answer } as never, tokenKey }, known);
  const request = { number: "1", signal: new AbortController().signal };
  await inRequest(
    request,
    () => {},
    () => asStranger(async () => void (await whoAsks({ cookies: {}, bearer }).catch(() => {}))),
  );
  return seen;
}

test("(S) a server remembers what the database said of a token, and nothing of an invented one or without an answer", async () => {
  const token = { kind: "token", asker: {}, workspaceId };
  assert.deepEqual(await heardOf(sealed, async () => token), [[workspaceId, "token", "counts"]]);
  for (const code of ["auth.required", "auth.token_ended", "auth.principal_inactive"]) {
    assert.deepEqual(await heardOf(sealed, async () => ({ code })), [[workspaceId, "token", "ended"]], code);
  }
  assert.deepEqual(await heardOf(sealed, async () => ({ code: "system.busy" })), [[workspaceId, "token", undefined]]);
  assert.deepEqual(await heardOf(sealed, () => Promise.reject(new Error("broken"))), [
    [workspaceId, "token", undefined],
  ]);
  const invented = `${sealed.slice(0, -4)}AAAA`;
  assert.deepEqual(await heardOf(invented, async () => ({ code: "auth.required" })), []);
});

test("(S) a request whose checks ask twice who is there does not wait for itself, and gives its turn back", async () => {
  const known = knownCallers();
  const tokens = { whoAsks: async () => ({ code: "system.busy" }) } as never;
  const whoAsks = byToken({ tokens, tokenKey }, known);
  const caller = { secret: sealed, workspaceId, seal: "token" } as const;
  const request = { number: "1", signal: new AbortController().signal };
  const report = () => {};
  await inRequest(request, report, () =>
    asStranger(async () => {
      await enterQueue(known, caller);
      await enterQueue(known, caller);
      await whoAsks({ cookies: {}, bearer: sealed });
    }),
  );
  // One that ends while it waits: the next one still gets its turn.
  const first = await known.enter(caller);
  let waiting: Promise<void> | undefined;
  await inRequest(request, report, () =>
    asStranger(async () => {
      waiting = enterQueue(known, caller);
    }),
  );
  first.done(undefined);
  await waiting;
  assert.equal((await known.enter(caller)).queue, workspaceId);
});
