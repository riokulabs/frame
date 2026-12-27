// What stands before a route of the app, and how its answer is sent.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { FindRoute, RouteMember, RouteOutcome, RouteRequest } from "@unpublished/http";
import { RefusedAnswer } from "../../src/answer/answer.ts";
import { failure, running } from "../support/app.ts";

const text = (body: string): RouteOutcome => ({ status: 200, headers: { "content-type": "text/plain" }, body });

/** An app with an open route at `/hello` and one for members at `/list`. It notes what each request did. */
async function withRoutes(
  t: TestContext,
  options: Parameters<typeof running>[1] = {},
  answer = async (_: RouteRequest): Promise<RouteOutcome> => text("ok"),
  methods: readonly string[] = ["GET", "HEAD"],
) {
  const events: string[] = [];
  const faults: unknown[] = [];
  const members: (RouteMember<string> | undefined)[] = [];
  const findRoute: FindRoute<string> = (method, [first, ...others]) => {
    if (others.length > 0 || !["hello", "list", "welcome"].includes(first ?? "")) {
      return undefined;
    }
    if (!methods.includes(method)) {
      return { allowed: methods };
    }
    return {
      name: `${method} /${first}`,
      isOpen: first !== "list",
      asksWho: first === "welcome",
      begin: () => ({
        async memberOf(user, workspaceId) {
          events.push("memberOf");
          return user === "ada" && workspaceId === "ws-acme" ? "Ada" : undefined;
        },
        async answer(request, member) {
          events.push("answer");
          members.push(member);
          return answer(request);
        },
        failed: (error) => faults.push(error),
        end: () => {
          if (events.at(-1) !== "end") {
            events.push("end");
          }
        },
      }),
    };
  };
  const app = await running(t, { findRoute, ...options }, { workspaces: "one" });
  return { ...app, events, faults, members };
}

test("an open route asks nobody who is there, whatever sign-in comes along", async (t) => {
  const { ask, calls, events, members } = await withRoutes(t);
  const { status, headers, body } = await ask("GET /hello", ["Cookie: s=ada", "Authorization: Bearer x"]);
  assert.deepEqual([status, body], [200, "ok"]);
  assert.deepEqual(headers, {
    "cache-control": "no-store",
    "content-type": "text/plain",
    "x-content-type-options": "nosniff",
  });
  assert.deepEqual([calls, events, members], [[], ["answer", "end"], [undefined]]);
});

test("an answer that cannot be sent has the code that the code around the route has chosen for that", async (t) => {
  const headers = { "access-control-allow-origin": "*" };
  const code = "system.outcome_unknown";
  const outcomes: RouteOutcome[] = [
    { status: 200, headers, codeIfUnsendable: code },
    { failure: { code: "access.denied" }, headers, codeIfUnsendable: code },
    { status: 200, headers: { "x-a": "a\nb" }, codeIfUnsendable: code },
    { status: 200, headers },
  ];
  const { ask, faults } = await withRoutes(t, {}, async () => outcomes.shift() ?? assert.fail());
  const codes = [];
  for (let count = 0; count < 4; count += 1) {
    codes.push(failure(await ask("GET /hello")).body.code);
  }
  assert.deepEqual([codes, faults.length], [[code, code, code, "system.unexpected"], 4]);
});

test("(S) a route hears who sent the request, whatever the request says of itself, and can say when to come again", async (t) => {
  const answer = async (request: RouteRequest): Promise<RouteOutcome> => ({
    failure: { code: "limit.exceeded", message: request.sender(), retryAfterSeconds: 90 },
  });
  const { ask } = await withRoutes(t, {}, answer);
  const { status, headers, body } = failure(await ask("GET /hello", ["X-Forwarded-For: 203.0.113.9"]));
  assert.deepEqual([status, headers["retry-after"], body.title], [429, "90", "127.0.0.1"]);
  assert.equal(JSON.stringify(body).includes("retryAfterSeconds"), false);
});

test("a route for members gets the member, and nobody else gets as far as its code", async (t) => {
  const { ask, events, members } = await withRoutes(t, {
    whoAsks: async ({ cookies }) =>
      cookies.s === undefined ? { kind: "nobody", code: "auth.required" } : { kind: "user", user: cookies.s },
  });
  assert.deepEqual(failure(await ask("GET /list")).body.code, "auth.required");
  assert.deepEqual(events, []);
  const stranger = failure(await ask("GET /list", ["Cookie: s=eve"]));
  assert.deepEqual([stranger.status, stranger.body.code], [404, "workspace.not_found"]);
  assert.deepEqual(events, ["memberOf", "end"]);
  assert.equal((await ask("GET /list", ["Cookie: s=ada"])).body, "ok");
  assert.deepEqual(
    members.map((member) => ({ workspaceId: member?.workspaceId, asker: member?.asker })),
    [{ workspaceId: "ws-acme", asker: "Ada" }],
  );
});

test("HEAD has the headers of GET and no body, and another method names those that there are", async (t) => {
  const { ask, events } = await withRoutes(t);
  const { status, headers, body } = await ask("HEAD /hello");
  assert.deepEqual([status, headers["content-type"], body], [200, "text/plain", ""]);
  events.length = 0;
  const wrong = await ask("POST /hello");
  assert.deepEqual([failure(wrong).status, failure(wrong).body.code], [405, "request.wrong_method"]);
  assert.equal(wrong.headers.allow, "GET, HEAD");
  assert.deepEqual(events, []);
});

test("an error of the code is a 500 without its text, and the request is closed", async (t) => {
  const broken = new Error("The password is hunter2");
  const { ask, events, faults, reports } = await withRoutes(t, {}, async () => Promise.reject(broken));
  const answer = await ask("GET /hello");
  assert.deepEqual([failure(answer).status, failure(answer).body.code], [500, "system.unexpected"]);
  assert.doesNotMatch(answer.body, /hunter2/);
  // Only the route can say in the log which one it is.
  assert.deepEqual([faults, reports], [[broken], []]);
  assert.deepEqual(events, ["answer", "end"]);
});

test("in development, whoever has neither the link nor a sign-in learns of no route", async (t) => {
  const { ask, events } = await withRoutes(t, { inDevelopment: true });
  const nothing = await ask("GET /.ready");
  for (const line of ["GET /hello", "GET /list", "POST /hello"]) {
    const { status, headers, body } = await ask(line);
    assert.deepEqual({ status, headers, body }, nothing, line);
  }
  assert.deepEqual(events, []);
  assert.equal((await ask("GET /hello", ["Cookie: s=ada"])).body, "ok");
});

test("in development, nobody gets as far as a route while the app cannot say who they are", async (t) => {
  const whoAsks = async () => ({ kind: "nobody", code: "system.busy" }) as const;
  const { ask, events } = await withRoutes(t, { inDevelopment: true, whoAsks });
  for (const line of ["GET /hello", "GET /list", "POST /hello"]) {
    assert.equal(failure(await ask(line, ["Cookie: s=ada"])).body.code, "system.busy", line);
  }
  assert.deepEqual(events, []);
});

test("(S) a page of another site cannot call a route with the sign-in of a member", async (t) => {
  const { ask, events } = await withRoutes(t, {}, undefined, ["POST"]);
  const send = (site: string) => ask("POST /list", ["Cookie: s=ada", `Sec-Fetch-Site: ${site}`]);
  const foreign = failure(await send("cross-site"));
  assert.deepEqual([foreign.status, foreign.body.code], [403, "auth.cross_site"]);
  assert.deepEqual(events, []);
  assert.equal((await send("same-origin")).body, "ok");
});

test("a request that is broken off is closed at once, also while the code of its route still runs", async (t) => {
  const { ask, events } = await withRoutes(t, { limits: { answer: 50 } }, () => new Promise(() => {}));
  assert.equal(failure(await ask("GET /hello")).body.code, "system.busy");
  assert.deepEqual(events, ["answer", "end"]);
});

test("whoever is broken off while a route changes something never hears that it can be sent again, and no change begins later", async (t) => {
  const over = Promise.withResolvers<void>();
  const begun: string[] = [];
  const never = () => new Promise<never>(() => {});
  const changing = async ({ run }: RouteRequest) => run("pay", never);
  const { ask } = await withRoutes(t, { limits: { answer: 50 } }, changing);
  const { code, retry } = failure(await ask("GET /hello")).body;
  assert.deepEqual([code, retry], ["system.outcome_unknown", false]);
  const late = await withRoutes(t, { limits: { answer: 50 } }, async ({ run }) => {
    await over.promise;
    return run("pay", () => {
      begun.push("pay");
      return never();
    }).then(() => text("paid"));
  });
  assert.equal(failure(await late.ask("GET /hello")).body.code, "system.busy");
  over.resolve();
  await setImmediate();
  assert.deepEqual(begun, []);
});

test("a program that ends its own request while a route changes something does not hear that it can be sent again", async (t) => {
  const caller = new AbortController();
  const { server } = await withRoutes(t, { limits: { closeDoor: 0 } }, async ({ run }) =>
    run("pay", () => {
      caller.abort();
      return new Promise<never>(() => {});
    }),
  );
  const asked = new Request("http://localhost/hello", { signal: caller.signal });
  const answer = await server.fetch(asked, { address: "127.0.0.1" });
  assert.equal(JSON.parse(await answer.text()).code, "system.outcome_unknown");
});

test("a server stops at once although the code of a route still runs whose caller has left", {
  timeout: 5_000,
}, async (t) => {
  const caller = new AbortController();
  const { server, events } = await withRoutes(t, { limits: { closeDoor: 0 } }, () => {
    caller.abort();
    return new Promise(() => {}); // As code that waits for records after the end of its request.
  });
  const asked = new Request("http://localhost/hello", { signal: caller.signal });
  assert.equal((await server.fetch(asked, { address: "127.0.0.1" })).status, 503);
  await server.stop();
  assert.deepEqual(events, ["answer", "end"]);
});

test("a route hears what stands behind the ?, and why a body cannot be read", async (t) => {
  const answer = async ({ query, hasBody, json }: RouteRequest) => {
    const isThere = await hasBody();
    const read = isThere ? await json() : { value: "nothing" };
    return text(JSON.stringify([query, isThere, "failure" in read ? read.failure.code : read.value]));
  };
  const { ask } = await withRoutes(t, {}, answer, ["POST"]);
  const json = "Content-Type: application/json";
  const send = async (headers: readonly string[], body = "") =>
    JSON.parse(
      (await ask("POST /hello?a=1&a=%C3%A9", [...headers, `Content-Length: ${body.length}`], undefined, body)).body,
    );
  const query = [
    ["a", "1"],
    ["a", "é"],
  ];
  assert.deepEqual(await send([]), [query, false, "nothing"]);
  assert.deepEqual(await send([json], '{"b":1}'), [query, true, { b: 1 }]);
  assert.deepEqual(await send([json], '{"b":'), [query, true, "request.invalid"]);
  assert.deepEqual(await send([], '{"b":1}'), [query, true, "request.invalid"]);
  assert.deepEqual(await send([json], `{"b":"${"x".repeat(1_000)}"}`), [query, true, "request.too_large"]);
});

test("a body that comes in pieces is let go of when nobody reads it, and no route can give the cookie of a sign-in", async (t) => {
  const events: string[] = [];
  const pieces = () =>
    new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          controller.enqueue(Buffer.from("piece"));
          controller.close();
        },
        cancel: () => void events.push("let go"),
      },
      { highWaterMark: 0 },
    );
  let headers: Record<string, string> = {};
  const { ask, reports, faults } = await withRoutes(t, {}, async () => ({ status: 200, headers, body: pieces() }));
  assert.match((await ask("GET /hello")).body, /piece/);
  assert.deepEqual(events, []);
  assert.equal((await ask("HEAD /hello")).body, "");
  assert.deepEqual(events, ["let go"]);
  for (headers of [{ "set-cookie": "s=ada" }, { "content-length": "3" }, { "access-control-allow-origin": "*" }]) {
    assert.equal(failure(await ask("GET /hello")).body.code, "system.unexpected");
  }
  assert.deepEqual(
    faults.map((error) => error instanceof RefusedAnswer && error.what),
    [
      "gave an answer with the cookie of a sign-in",
      "gave an answer with the header content-length",
      "gave an answer with a header that begins with access-control-",
    ],
  );
  assert.deepEqual(reports, []);
});

test("(S) a page that asks who is signed in hears of a member of this company, and of nobody else", async (t) => {
  const { ask, events, members } = await withRoutes(t, {
    whoAsks: async ({ cookies, bearer }) =>
      bearer !== undefined
        ? { kind: "token", workspaceId: "ws-acme", asker: "a program" }
        : cookies.s === undefined
          ? { kind: "nobody", code: "auth.required" }
          : { kind: "user", user: cookies.s },
  });
  const nobody = await ask("GET /welcome");
  assert.equal(nobody.status, 200);
  // One of another company, a program with a token, and somebody without a sign-in that counts.
  for (const headers of [["Cookie: s=eve"], ["Authorization: Bearer x"], ["Cookie: t=ada"]]) {
    assert.deepEqual(await ask("GET /welcome", headers), nobody);
  }
  assert.deepEqual(members, [undefined, undefined, undefined, undefined]);
  await ask("GET /welcome", ["Cookie: s=ada"]);
  assert.deepEqual(members.at(-1), { workspaceId: "ws-acme", asker: "Ada" });
  assert.equal(events.filter((event) => event === "end").length, 5);
});

test("a request that got no connection hears whose fault it is, when to come back, and nothing of others", async (t) => {
  let why: { isShort: boolean; takesTooMuch: boolean } | undefined;
  const { ask } = await withRoutes(t, { whyRefused: () => why }, async () => ({
    failure: { code: "system.busy", message: "A" },
  }));
  const refused = async (from: string) => {
    const { status, headers, body } = await ask(from);
    const { request: _, title: _title, fix: _fix, ...shown } = JSON.parse(body);
    return { ...shown, status, after: Number(headers["retry-after"]) };
  };
  for (const [isShort, takesTooMuch, code, [least, most]] of [
    [false, false, "system.busy", [1, 5]],
    [true, false, "system.busy", [2, 10]],
    [false, true, "limit.exceeded", [1, 5]],
    [true, true, "limit.exceeded", [2, 10]],
  ] as const) {
    why = { isShort, takesTooMuch };
    const seen = new Set<number>();
    for (let time = 0; time < 40; time += 1) {
      const { after, ...shown } = await refused("GET /hello");
      const status = takesTooMuch ? 429 : 503;
      assert.deepEqual(shown, { code, status, retry: true, ...(takesTooMuch && { limit: "core.turns" }) });
      assert.ok(after >= least && after <= most, `${after}`);
      seen.add(after);
    }
    assert.ok(seen.size > 1, "not all at the same moment");
  }
  // It had its connections, so something else was in the way.
  why = undefined;
  assert.deepEqual(await refused("GET /hello"), { code: "system.busy", status: 503, retry: true, after: 1 });
});

test("(S) whoever may have caused something outside of the app is never told to send it again for want of a connection", async (t) => {
  for (const code of ["system.busy", "workspace.unavailable"]) {
    for (const why of [undefined, { isShort: false, takesTooMuch: false }, { isShort: true, takesTooMuch: true }]) {
      let hasBegun = true;
      const answer = async (request: RouteRequest): Promise<RouteOutcome> => {
        if (hasBegun) {
          request.beginOutside(); // Such as taking money at another service. A GET never says so.
        }
        return { failure: { code } };
      };
      const { ask } = await withRoutes(t, { whyRefused: () => why }, answer, ["POST"]);
      const paid = await ask("POST /hello");
      const { code: heard, retry } = JSON.parse(paid.body);
      assert.deepEqual([heard, retry, paid.headers["retry-after"]], ["system.outcome_unknown", false, undefined]);
      hasBegun = false; // Refused before its first line, or a GET.
      assert.equal(JSON.parse((await ask("POST /hello")).body).retry, true);
    }
  }
});
