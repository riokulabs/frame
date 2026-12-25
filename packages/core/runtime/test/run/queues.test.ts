// What a server remembers of a token, by what the database says of it.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type KnownCallers, knownCallers, sealSignIn } from "@unpublished/control-plane";
import { roleStore } from "@unpublished/data";
import { DatabaseError, strangers } from "@unpublished/database";
import { sealed } from "../../src/run/accounts.ts";
import { type Counts, countRequests } from "../../src/run/in-progress.ts";
import { asStranger, enterQueue, heardOfCaller } from "../../src/run/queues.ts";
import { inRequest } from "../../src/run/request-context.ts";
import { databaseForRequest } from "../../src/run/request-database.ts";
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
const tokenText = `fwt_${Buffer.concat([front, seal]).toString("base64url")}`;

/** What the server hears of this token, and in which workspace it stood. */
async function heardOf(bearer: string, answer: () => Promise<unknown>) {
  const seen: unknown[] = [];
  const known: KnownCallers = {
    lineOf: ({ workspaceId: at }) => ({ queue: at, waiting: 0 }),
    enter: async ({ workspaceId: at, seal: by }) => ({ queue: at, done: (heard) => seen.push([at, by, heard]) }),
  };
  const whoAsks = byToken({ tokens: { whoAsks: answer } as never, tokenKey }, { known, counts: countRequests(1000) });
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
  assert.deepEqual(await heardOf(tokenText, async () => token), [[workspaceId, "token", "counts"]]);
  for (const code of ["auth.required", "auth.token_ended", "auth.principal_inactive"]) {
    assert.deepEqual(await heardOf(tokenText, async () => ({ code })), [[workspaceId, "token", "ended"]], code);
  }
  assert.deepEqual(await heardOf(tokenText, async () => ({ code: "system.busy" })), [
    [workspaceId, "token", undefined],
  ]);
  assert.deepEqual(await heardOf(tokenText, () => Promise.reject(new Error("broken"))), [
    [workspaceId, "token", undefined],
  ]);
  const invented = `${tokenText.slice(0, -4)}AAAA`;
  assert.deepEqual(await heardOf(invented, async () => ({ code: "auth.required" })), []);
});

test("(S) a request whose checks ask twice who is there does not wait for itself, and gives its turn back", async () => {
  const known = knownCallers();
  const tokens = { whoAsks: async () => ({ code: "system.busy" }) } as never;
  const whoAsks = byToken({ tokens, tokenKey }, { known, counts: countRequests(1000) });
  const caller = { secret: tokenText, workspaceId, seal: "token" } as const;
  const request = { number: "1", signal: new AbortController().signal };
  const report = () => {};
  await inRequest(request, report, () =>
    asStranger(async () => {
      await enterQueue({ known, counts: countRequests(1000) }, caller);
      await enterQueue({ known, counts: countRequests(1000) }, caller);
      await whoAsks({ cookies: {}, bearer: tokenText });
    }),
  );
  // One that ends while it waits: the next one still gets its turn.
  const first = await known.enter(caller);
  let waiting: Promise<boolean> | undefined;
  await inRequest(request, report, () =>
    asStranger(async () => {
      waiting = enterQueue({ known, counts: countRequests(1000) }, caller);
    }),
  );
  first.done(undefined);
  await waiting;
  assert.equal((await known.enter(caller)).queue, workspaceId);
});

/** What the server hears of a sign-in with a seal, and what its request gets. */
async function heardOfSignIn(t: TestContext, whoAsks: () => Promise<{ user: string } | undefined>, member?: object) {
  t.mock.method(roleStore, "memberOf", async () => member);
  const seen: unknown[] = [];
  const known: KnownCallers = {
    lineOf: ({ workspaceId: at }) => ({ queue: at, waiting: 0 }),
    enter: async ({ secret, seal: by }) => ({ queue: "new sign-ins", done: (heard) => seen.push([secret, by, heard]) }),
  };
  const accounts = sealed({ whoAsks } as never, { tokenKey, workspaceId }, { known, counts: countRequests(1000) });
  const read = async (_: string, run: (session: object) => unknown) => Promise.resolve().then(() => run({}));
  const database = { engine: "postgres", read } as never;
  let answer: unknown;
  await inRequest(
    { number: "1", signal: new AbortController().signal },
    () => {},
    () =>
      asStranger(async () => {
        const found = await accounts.whoAsks(sealSignIn("a secret", tokenKey)).catch(({ code }) => code);
        answer =
          typeof found === "object" ? await databaseForRequest(database).memberOf(found.user, workspaceId) : found;
      }),
  );
  return { seen, answer };
}

test("(S) a server remembers of a sign-in whether it has a member here, and that it has ended", async (t) => {
  const user = async () => ({ user: "ana" });
  const heard = async (...given: [() => Promise<{ user: string } | undefined>, object?]) =>
    (await heardOfSignIn(t, ...given)).seen;
  assert.deepEqual(await heard(user, { member: "member of ana" }), [["a secret", "sign-in", "counts"]]);
  assert.deepEqual(await heard(user), [["a secret", "sign-in", "not here"]]);
  assert.deepEqual(await heard(async () => undefined), [["a secret", "sign-in", "ended"]]);
  const full = async () => Promise.reject(new DatabaseError("database.busy", "All are in use."));
  assert.deepEqual(await heardOfSignIn(t, full), {
    seen: [["a secret", "sign-in", undefined]],
    answer: "workspace.unavailable",
  });
});

test("(S) of those who wait for one secret, 20 count for its workspace, and any more for the strangers", async () => {
  const lines: string[] = [];
  const counts: Counts = {
    begin(line) {
      lines.push(line);
      return { moveTo: () => {}, becomeStream: () => undefined, end: () => {} };
    },
  };
  const entrance = { known: knownCallers(), counts };
  const caller = { secret: tokenText, workspaceId, seal: "token" } as const;
  const first = await entrance.known.enter(caller);
  const others = Array.from({ length: 25 }, (_, index) =>
    inRequest(
      { number: String(index), signal: new AbortController().signal },
      () => {},
      () =>
        asStranger(async () => {
          await enterQueue(entrance, caller);
          heardOfCaller("counts");
        }),
    ),
  );
  first.done("counts");
  await Promise.all(others);
  assert.deepEqual(lines, [...Array(20).fill(workspaceId), ...Array(5).fill(strangers)]);
});
