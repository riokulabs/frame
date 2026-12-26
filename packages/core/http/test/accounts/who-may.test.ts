// Who reaches the addresses for signing in, and what their cookie is worth afterwards (RFC 45 rules 1, 2, 22, 23, 25 and 27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { failure, ping, running } from "../support/app.ts";
import {
  addresses,
  away,
  bodies,
  codeOf,
  forAll,
  link,
  older,
  password,
  ready,
  secret,
  signingIn,
} from "./support/signing-in.ts";

const ownPage = ["Sec-Fetch-Site: same-origin"];
const edge = "/w/acme/api/ping";

test("RFC 45 rule 23: another website signs nobody in or out, also without a cookie", async (t) => {
  const { post, calls, cookie } = await signingIn(t);
  const signedIn = [`${cookie}=${older}`];
  const foreign = [
    { headers: ["Sec-Fetch-Site: cross-site"] },
    { headers: ["Sec-Fetch-Site: same-site"] },
    { headers: ["Sec-Fetch-Site: cross-site"], cookies: signedIn },
    // It could be anybody, and the browser says nothing.
    { headers: [], cookies: signedIn },
  ];
  for (const address of addresses) {
    for (const sent of foreign) {
      const heard = failure(await post(address, sent));
      assert.deepEqual([heard.status, heard.body.code], [403, "auth.cross_site"], `${address} ${inspect(sent)}`);
      assert.equal("set-cookie" in heard.headers, false);
    }
    // In development, a page of a foreign address is a stranger already (RFC 31 rule 17).
    for (const origin of ["https://bad.example", "null"]) {
      assert.deepEqual(await post(address, { headers: [`Origin: ${origin}`] }), ready, `${address} ${origin}`);
    }
  }
  assert.deepEqual(calls, []);
});

test("RFC 45 rule 23: the app's own pages and those of allowOrigins may, and so may curl", async (t) => {
  const { post, port, cookie } = await signingIn(t);
  const cookies = [`${cookie}=${older}`];
  for (const headers of [
    ownPage,
    ["Sec-Fetch-Site: none"],
    [`Origin: http://localhost:${port}`],
    ["Origin: https://page.example", "Sec-Fetch-Site: cross-site"],
  ]) {
    for (const address of addresses) {
      assert.equal((await post(address, { headers })).status, 200, `${address} ${headers}`);
      assert.equal((await post(address, { headers, cookies })).status, 200, `${address} ${headers}`);
    }
  }
  const { headers } = await post("link", { headers: ["Origin: https://page.example"] });
  assert.deepEqual(headers, {
    ...{ ...forAll, "content-type": "application/json", vary: "Origin" },
    ...{ "access-control-allow-origin": "https://page.example", "access-control-allow-credentials": "true" },
  });
});

test("RFC 45 rule 22: without the cookie of the link, everybody is a stranger, also with a sign-in", async (t) => {
  const { post, calls, cookie } = await signingIn(t);
  for (const address of addresses) {
    for (const cookies of [[], [`${cookie}=${secret}`]]) {
      const heard = await post(address, { isStranger: true, cookies, headers: ownPage });
      assert.deepEqual(heard, ready, address);
    }
  }
  assert.deepEqual(calls, []);
});

test("RFC 45 rules 1 and 2: in production, and without a provider, none of the addresses is there", async (t) => {
  const production = await signingIn(t, { inDevelopment: false });
  // A person whom the app knows, so that the answer is not that of somebody unknown.
  const known = ["s=ada"];
  for (const address of addresses) {
    const heard = await production.post(address, { cookies: known, headers: ownPage });
    assert.equal(codeOf(heard), "request.unknown_address", address);
  }
  const cookies = [`${production.cookie}=${secret}`];
  assert.equal(codeOf(await production.send(edge, { method: "GET", cookies })), "auth.required");
  assert.deepEqual(production.calls, []);

  const { ask } = await running(t, { inDevelopment: true });
  assert.equal(codeOf(await ask("POST /.auth/sign-in", ["Cookie: s=ada", ...ownPage])), "request.unknown_address");
});

test("RFC 45 rule 21: only these five addresses, and only with POST", async (t) => {
  const { send, post, calls } = await signingIn(t);
  const cookies = ["s=ada"];
  for (const path of ["/.auth", "/.auth/other", "/.auth/sign-in/x", "/.auth/SIGN-IN", "/w/acme/.auth/sign-in"]) {
    assert.equal(codeOf(await send(path, { cookies, headers: ownPage })), "request.unknown_address", path);
  }
  for (const address of addresses) {
    for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
      const { status, headers, body } = failure(await post(address, { method }));
      assert.deepEqual(
        [status, headers.allow, body.code],
        [405, "POST", "request.wrong_method"],
        `${method} ${address}`,
      );
    }
  }
  assert.deepEqual(calls, []);
});

/** Accounts that know which sign-ins count, and end them as the real ones do. `lost` can end none. */
function counting(...secrets: readonly string[]) {
  const valid = new Set(secrets);
  const end = async (one?: string) => {
    if (one === "lost") {
      throw away;
    }
    valid.delete(one ?? "");
  };
  const enter = async (_given: string, given: string, _from: object, one?: string) => {
    if (given !== password) {
      return { ok: false, code: "auth.failed" } as const;
    }
    await end(one);
    valid.add(secret);
    return { ok: true, user: "user-ana", secret, known: "k" } as const;
  };
  const whoAsks = async (one: string) => (valid.has(one) ? { user: "ana", proven: true } : undefined);
  return { valid, accounts: { finish: enter, signIn: enter, signOut: end, whoAsks } };
}
const five = ["one", "two", "three", "four", "five"];

test("RFC 45 rule 20: signing in or out ends each sign-in whose cookie came", async (t) => {
  for (const [address, left] of [
    ["sign-in", ["other", secret]],
    ["finish", ["other", secret]],
    ["sign-out", ["other"]],
  ] as const) {
    for (const sent of [["one", "two"], ["unknown", "one", "two"], ["one", "two", "two"], five]) {
      const { valid, accounts } = counting("other", ...sent.filter((one) => one !== "unknown"));
      const { post, cookie } = await signingIn(t, { accounts });
      const { status, headers } = await post(address, {
        cookies: sent.map((one) => `${cookie}=${one}`),
        headers: ownPage,
      });
      assert.deepEqual([status, "set-cookie" in headers, [...valid]], [200, true, left], `${address} ${sent}`);
    }
  }
});

test("RFC 45 rule 20: one that fails ends none of them, and sets no cookie", async (t) => {
  const { valid, accounts } = counting("one", "two");
  const { post, send, cookie } = await signingIn(t, { accounts });
  const more = { cookies: [`${cookie}=one`, `${cookie}=two`], headers: ownPage };
  const wrong = await post("sign-in", { ...more, body: { address: "ana@example.com", password: "wrong" } });
  assert.deepEqual([codeOf(wrong), "set-cookie" in wrong.headers], ["auth.failed", false]);
  const foreign = await send("/.auth/sign-out", { ...more, headers: ["Sec-Fetch-Site: cross-site"] });
  assert.equal(codeOf(foreign), "auth.cross_site");
  assert.deepEqual([...valid], ["one", "two"]);

  for (const address of ["sign-in", "sign-out"] as const) {
    const late = await post(address, { ...more, cookies: [`${cookie}=one`, `${cookie}=lost`] });
    assert.deepEqual([codeOf(late), "set-cookie" in late.headers], ["system.busy", false]);
  }
});

test("(S) RFC 36 rule 22: two cookies of a sign-in count for nobody everywhere else, and six nowhere", async (t) => {
  const { post, send, calls, cookie } = await signingIn(t);
  const refusedWith = async (secrets: readonly string[], path: string, body?: object) => {
    const cookies = secrets.map((one) => `${cookie}=${one}`);
    const { headers, body: said } = failure(await send(path, { cookies, headers: ownPage, body }));
    assert.deepEqual([said.code, "set-cookie" in headers], ["auth.required", false], path);
  };
  for (const secrets of [
    [secret, older],
    [secret, secret],
  ]) {
    await refusedWith(secrets, edge);
    await refusedWith(secrets, "/.auth/sign-up", bodies["sign-up"]);
    await refusedWith(secrets, "/.auth/link", bodies.link);
  }
  for (const address of addresses) {
    await refusedWith([...five, "six"], `/.auth/${address}`, bodies[address]);
  }
  assert.deepEqual(calls, []);
  assert.equal((await post("sign-in", { headers: ownPage })).status, 200);
});

test("RFC 45 rule 27: the cookie says who asks an edge, and what else says it still counts", async (t) => {
  const { send, asked, calls, cookie } = await signingIn(t);
  const get = (...cookies: string[]) => send(edge, { method: "GET", cookies });
  assert.equal((await get(`${cookie}=${secret}`)).status, 200);
  assert.equal(codeOf(await get(`${cookie}=${older}`)), "auth.required");
  assert.equal((await get("s=ada")).status, 200);
  assert.equal(codeOf(await get()), "auth.required");
  const names = ["acme", undefined, undefined]; // The address names the workspace.
  assert.deepEqual(calls, [
    ["whoAsks", secret, names],
    ["whoAsks", older, names],
  ]);
  const at = { edge: "ping", workspaceId: "ws-acme" };
  assert.deepEqual(asked, [
    { ...at, asker: "member of ana" },
    { ...at, asker: "member of ada" },
  ]);
  // As with every sign-in: a change needs the sign of the own page (RFC 36 rule 18).
  assert.equal(codeOf(await send(edge, { cookies: [`${cookie}=${secret}`] })), "auth.cross_site");
});

test("RFC 45 rule 30: while the database is away, nobody with a cookie is taken for somebody unknown", async (t) => {
  const { send, cookie, reports } = await signingIn(t, { accounts: { whoAsks: () => Promise.reject(away) } });
  for (const isStranger of [false, true]) {
    const heard = await send(edge, { method: "GET", cookies: [`${cookie}=${secret}`], isStranger });
    assert.deepEqual([heard.status, codeOf(heard)], [503, "system.busy"]);
  }
  assert.deepEqual(reports, []);
});

test("RFC 36 rule 29: no edge can set the cookie of a sign-in", async (t) => {
  const port = { name: "" };
  const answer = async () => ({ status: 200, headers: { "Set-Cookie": `${port.name}=x` } });
  const { send, cookie } = await signingIn(t, { edges: [ping(answer)] });
  port.name = cookie;
  const heard = await send(edge, { method: "GET", cookies: [`${cookie}=${secret}`] });
  assert.equal(codeOf(heard), "system.unexpected");
});

test("no password, link or secret stands in a report, and none in an answer but in the cookie", async (t) => {
  const { post, reports } = await signingIn(t, { sendMail: () => Promise.reject(new Error("away")) });
  const isIn = (text: string) => [password, link, secret].some((one) => text.includes(one));
  for (const address of addresses) {
    for (const sent of [{}, { method: "PUT" }, { type: "text/plain" }, { headers: ["Sec-Fetch-Site: cross-site"] }]) {
      const { headers, body } = await post(address, sent);
      const { "set-cookie": _, ...others } = headers;
      assert.equal(isIn(body + inspect(others)), false, `${address} ${inspect(sent)}`);
    }
  }
  assert.equal(reports.length, 2); // The mails of `sign-up` and `new-password`.
  assert.equal(isIn(inspect(reports, { depth: 9 })), false);
});
