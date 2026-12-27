// What a server remembers of a token, by what the database says of it.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type KnownCallers, knownCallers, sealSignIn } from "@unpublished/control-plane";
import { roleStore } from "@unpublished/data";
import { DatabaseError, newSignIns, strangers } from "@unpublished/database";
import { sealed } from "../../src/run/accounts.ts";
import { type Counts, countRequests } from "../../src/run/in-progress.ts";
import { arriveAt, asCompany, asStranger, enterQueue, heardOfCaller } from "../../src/run/queues.ts";
import { inRequest } from "../../src/run/request-context.ts";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { beginInLine } from "../../src/run/request-place.ts";
import { byToken, whyRefused } from "../../src/run/serve.ts";
import { requestOf } from "../support/request-of.ts";

const workspaceId = "019b0000-0000-7000-8000-00000000000a";
// Made with a key of 32 times 7: a change of how a token is written shows here.
const tokenKey = new Uint8Array(32).fill(7);
const tokenKeys = {
  ...{ counting: [tokenKey], forSignIn: tokenKey, isOld: false },
  ready: async () => {},
  beforeNewToken: async () => undefined,
  forNewToken: async () => tokenKey,
};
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
    forget() {},
    enter: async ({ workspaceId: at, seal: by }) => ({ queue: at, done: (heard) => seen.push([at, by, heard]) }),
  };
  const whoAsks = byToken({ tokens: { whoAsks: answer } as never, tokenKeys }, { known, counts: countRequests(1000) });
  const request = requestOf();
  await inRequest(
    request,
    () => {},
    () => asStranger(async () => void (await whoAsks({ cookies: {}, workspaceNames: [], bearer }).catch(() => {}))),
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
  const whoAsks = byToken({ tokens, tokenKeys }, { known, counts: countRequests(1000) });
  const caller = { secret: tokenText, workspaceId, seal: "token" } as const;
  const request = requestOf();
  const report = () => {};
  await inRequest(request, report, () =>
    asStranger(async () => {
      await enterQueue({ known, counts: countRequests(1000) }, caller);
      await enterQueue({ known, counts: countRequests(1000) }, caller);
      await whoAsks({ cookies: {}, workspaceNames: [], bearer: tokenText });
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
  t.mock.method(roleStore, "membersOf", async () => new Map(member && [["ana", member]]));
  const seen: unknown[] = [];
  const known: KnownCallers = {
    lineOf: ({ workspaceId: at }) => ({ queue: at, waiting: 0 }),
    forget() {},
    enter: async ({ secret, seal: by }) => ({ queue: "new sign-ins", done: (heard) => seen.push([secret, by, heard]) }),
  };
  const accounts = sealed({ whoAsks } as never, { tokenKeys }, { known, counts: countRequests(1000) });
  const read = async (_: string, run: (session: object) => unknown) => Promise.resolve().then(() => run({}));
  const database = { engine: "postgres", read } as never;
  let answer: unknown;
  await inRequest(
    requestOf(),
    () => {},
    () =>
      asStranger(async () => {
        const found = await accounts.whoAsks(sealSignIn("a secret", tokenKey), ["acme"]).catch(({ code }) => code);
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

/** Counts that take everybody, and write down in which line each place is. */
function linesOf() {
  const places: string[][] = [];
  const counts: Counts = {
    begin(line) {
      const lines = [line];
      places.push(lines);
      return { moveTo: (to) => lines.push(to), becomeStream: () => undefined, end: () => {} };
    },
  };
  return { places, counts };
}
const asRequest = (run: () => Promise<void>) =>
  inRequest(
    requestOf(),
    () => {},
    () => asStranger(run),
  );

test("(S) of those who wait for one secret, 20 count for its workspace, and any more for the strangers", async () => {
  const { places, counts } = linesOf();
  const entrance = { known: knownCallers(), counts };
  const caller = { secret: tokenText, workspaceId, seal: "token" } as const;
  const first = await entrance.known.enter(caller);
  const others = Array.from({ length: 25 }, () =>
    asRequest(async () => {
      await enterQueue(entrance, caller);
      heardOfCaller("counts");
    }),
  );
  first.done("counts");
  await Promise.all(others);
  assert.deepEqual(
    places.map(([begun]) => begun),
    [...Array(20).fill(workspaceId), ...Array(5).fill(strangers)],
  );
});

test("(S) the place goes to the line of whoever asks, as soon as that is known", async () => {
  const { places, counts } = linesOf();
  const entrance = { known: knownCallers(), counts };
  const signIn = (secret: string) => ({ secret, workspaceId, seal: "sign-in" }) as const;
  // It waits for the answer that another request gets about the same sign-in, and moves with that.
  const first = await entrance.known.enter(signIn("one"));
  const waiting = asRequest(async () => {
    await enterQueue(entrance, signIn("one"));
    assert.deepEqual(places, [[newSignIns, workspaceId]]);
  });
  first.done("counts");
  await waiting;
  // These two ask the database themselves.
  for (const [secret, heard, line] of [
    ["two", "counts", workspaceId],
    ["three", "ended", strangers],
  ] as const) {
    await asRequest(async () => {
      await enterQueue(entrance, signIn(secret));
      heardOfCaller(heard);
      assert.deepEqual([places.at(-1)?.[0], places.at(-1)?.at(-1)], [newSignIns, line], secret);
    });
  }
});

test("(S) an ended sign-in takes one turn of the new ones, whatever companies it names, and then stands with the strangers", async () => {
  const { places, counts } = linesOf();
  const entrance = { known: knownCallers(), counts };
  const accounts = sealed({ whoAsks: async () => undefined } as never, { tokenKeys }, entrance);
  const lines: (string | undefined)[] = [];
  for (const name of ["acme", "invented", "No name", undefined]) {
    await asRequest(async () => {
      assert.equal(await accounts.whoAsks(sealSignIn("a secret", tokenKey), [name]), undefined);
      lines.push(places.at(-1)?.[0]);
    });
  }
  assert.deepEqual(lines, [newSignIns, strangers, strangers, strangers]);
});

test("(S) a sign-in that is remembered as ended and counts all the same goes on, with the strangers until its member is found", async () => {
  const { places, counts } = linesOf();
  const entrance = { known: knownCallers(), counts };
  const caller = { secret: "one", workspaceId: "acme by its name", seal: "sign-in" } as const;
  (await entrance.known.enter(caller)).done("ended");
  await asRequest(async () => {
    await enterQueue(entrance, caller);
    assert.equal(await arriveAt(workspaceId), true);
    heardOfCaller("counts", workspaceId);
  });
  assert.deepEqual([...new Set(places.at(-1))], [strangers, workspaceId]);
  assert.equal(entrance.known.lineOf(caller).queue, workspaceId);
});

test("(S) all names that no company can have are one for what a server remembers", async () => {
  const asked: string[] = [];
  const known: KnownCallers = {
    lineOf: ({ workspaceId: at }) => ({ queue: at, waiting: 0 }),
    forget() {},
    enter: async ({ workspaceId: at }) => {
      asked.push(at);
      return { queue: strangers, done() {} };
    },
  };
  const accounts = sealed(
    { whoAsks: async () => undefined } as never,
    { tokenKeys },
    { known, counts: countRequests(9) },
  );
  for (const name of ["x".repeat(10_000), "Acme", "a/b", "acme", undefined]) {
    await asRequest(async () => void (await accounts.whoAsks("a secret", [name])));
  }
  assert.equal(new Set(asked.slice(0, 3)).size, 1);
  assert.equal(new Set(asked).size, 3);
});

test("(S) a sign-in that counts waits in the line of its company, which the server knows by how the request names it", async () => {
  const { places, counts } = linesOf();
  const entrance = { known: knownCallers(), counts };
  const caller = { secret: "one", workspaceId: "acme by its name", seal: "sign-in" } as const;
  // The third time, its name belongs to another company. So nothing is known of it, and its line is that of the new ones.
  for (const [company, ...lines] of [
    [workspaceId, newSignIns, workspaceId],
    [workspaceId, workspaceId],
    ["another company", workspaceId, newSignIns, "another company"],
    ["another company", "another company"],
  ] as const) {
    await asRequest(async () => {
      await enterQueue(entrance, caller);
      assert.equal(await arriveAt(company), true);
      heardOfCaller("counts", company);
      assert.deepEqual([...new Set(places.at(-1))], lines);
    });
  }
});

test("(S) a signed message leaves the strangers before its company is looked for", async () => {
  const { places, counts } = linesOf();
  await asRequest(async () => {
    beginInLine(counts, strangers);
    const found = await asCompany(async () => {
      assert.deepEqual(places, [[strangers, newSignIns]]);
      return workspaceId;
    });
    assert.equal(found, workspaceId);
  });
  assert.deepEqual(places, [[strangers, newSignIns, workspaceId]]);
});

test("(S) whoever gets no place hears the limit that is full, and whose fault it is", async () => {
  const caller = { secret: tokenText, workspaceId, seal: "token" } as const;
  for (const [refusal, takesTooMuch] of [
    ["share", true],
    ["full", false],
  ] as const) {
    await asRequest(async () => {
      assert.equal(whyRefused(), undefined);
      assert.equal(await enterQueue({ known: knownCallers(), counts: { begin: () => refusal } }, caller), false);
      assert.deepEqual(whyRefused(), { isShort: false, takesTooMuch, limit: "core.requestsAtOnce" });
    });
  }
});
