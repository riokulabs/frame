// Signing up, in and out, through a real server, with accounts that the test makes up (RFC 45 rules 4, 11 to 16, 19 to 25 and 30).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { failure } from "../support/app.ts";
import { send as sendText } from "../support/connection.ts";
import {
  addresses,
  away,
  bodies,
  codeOf,
  forAll,
  home,
  known,
  link,
  older,
  password,
  secret,
  signingIn,
} from "./support/signing-in.ts";

const json = { ...forAll, "content-type": "application/json" };
const problem = { ...forAll, "content-type": "application/problem+json" };
const problem401 = { ...problem, "www-authenticate": "Bearer" };
const kept = (name: string) => `${name}=${secret}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`;
const knownBrowser = (port: number) => `known-${port}=${known}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax`;
const gone = (name: string) => `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;

test("RFC 45 rule 21: each address gives its answer, and the cookie where somebody is signed in or out", async (t) => {
  const { post, calls, mails, cookie, port } = await signingIn(t);
  const both = { "set-cookie": `${kept(cookie)}\n${knownBrowser(port)}` };
  const ok = (data: object, more: object = {}) => ({
    ...{ status: 200, headers: { ...json, ...more }, body: JSON.stringify({ data }) },
  });
  assert.deepEqual(await post("sign-up"), ok({ sent: true }));
  assert.deepEqual(await post("new-password"), ok({ sent: true }));
  assert.deepEqual(await post("link"), ok({ for: "sign-up", address: "ana@example.com" }));
  assert.deepEqual(await post("finish"), ok({ user: "user-ana" }, both));
  assert.deepEqual(await post("sign-in"), ok({ user: "user-ana" }, both));
  assert.deepEqual(await post("sign-out"), ok({ signedOut: true }, { "set-cookie": gone(cookie) }));
  assert.deepEqual(calls, [
    ["askToSignUp", "Ana@example.com", home],
    ["askForNewPassword", "Ana@example.com", home],
    ["lookAt", link],
    ["finish", link, password, home, undefined],
    ["signIn", "Ana@example.com", password, home, undefined],
  ]);
  assert.deepEqual(mails, [
    { mail: "sign-up", to: "ana@example.com", link },
    { mail: "new-password", to: "ana@example.com", link },
  ]);
});

test("RFC 45 rule 20: the sign-in that a browser had until now is named, so that it ends", async (t) => {
  const { post, calls, cookie } = await signingIn(t);
  const sent = { cookies: [`${cookie}=${older}`], headers: ["Sec-Fetch-Site: same-origin"] };
  for (const address of ["finish", "sign-in", "sign-out"] as const) {
    assert.equal((await post(address, sent)).status, 200);
  }
  assert.deepEqual(calls, [
    ["finish", link, password, home, older],
    ["signIn", "Ana@example.com", password, home, older],
    ["signOut", older],
  ]);
});

test("RFC 45 rule 13: the answer is the same for a taken address, and for a mail that fails or never ends", async (t) => {
  const error = new Error("the server for mail is away");
  const free = await (await signingIn(t)).post("sign-up");
  const taken = await signingIn(t, {
    accounts: { askToSignUp: async () => ({ ok: true, mail: { mail: "sign-up-taken", to: "ana@example.com" } }) },
  });
  assert.deepEqual(await taken.post("sign-up"), free);
  assert.deepEqual(taken.mails, [{ mail: "sign-up-taken", to: "ana@example.com" }]);
  // RFC 52 rule 13: the address got enough mails.
  const enough = await signingIn(t, { accounts: { askToSignUp: async () => ({ ok: true }) } });
  assert.deepEqual(await enough.post("sign-up"), free);
  await setImmediate();
  assert.deepEqual(enough.mails, []);
  const never = await signingIn(t, { sendMail: () => new Promise(() => {}) });
  assert.deepEqual(await never.post("sign-up"), free);
  const throwing = (): never => {
    throw error;
  };
  for (const sendMail of [() => Promise.reject(error), throwing]) {
    const { post, reports } = await signingIn(t, { sendMail });
    assert.deepEqual(await post("sign-up"), free);
    await setImmediate();
    assert.partialDeepStrictEqual(reports, [{ event: "system.unexpected", error }]);
  }
});

test("RFC 51 rule 16: a new password can be asked for where nobody may sign up, and every address hears the same", async (t) => {
  const taken = await signingIn(t, {}, { signUp: false });
  const unknown = await signingIn(
    t,
    { accounts: { askForNewPassword: async () => ({ ok: true }) } },
    { signUp: false },
  );
  const heard = await taken.post("new-password");
  assert.deepEqual([heard.status, heard.body], [200, '{"data":{"sent":true}}']);
  assert.deepEqual(await unknown.post("new-password"), heard);
  await setImmediate();
  assert.deepEqual([taken.mails.length, unknown.mails], [1, []]);
});

test("RFC 51 rules 8 and 17: whoever changed their password is in, and is told by mail", async (t) => {
  const mail = { mail: "password-changed", to: "ana@example.com" } as const;
  const finish = async () => ({ ok: true, user: "user-ana", secret, known, mail }) as const;
  const { post, mails, cookie, port } = await signingIn(t, { accounts: { finish } });
  const { status, headers, body } = await post("finish");
  assert.deepEqual(
    [status, headers["set-cookie"], body],
    [200, `${kept(cookie)}\n${knownBrowser(port)}`, '{"data":{"user":"user-ana"}}'],
  );
  await setImmediate();
  assert.deepEqual(mails, [mail]);
  // The password counts all the same if that mail fails.
  const failing = await signingIn(t, { accounts: { finish }, sendMail: () => Promise.reject(new Error("away")) });
  assert.equal((await failing.post("finish")).status, 200);
});

test("RFC 45 rule 21: a field too few, too many, or no text is refused, and nothing of it is shown", async (t) => {
  const { post, calls } = await signingIn(t);
  const both = "an object with address and password, and nothing else";
  const wrong: [body: unknown, faults: object[]][] = [
    [{ address: "a@example.com" }, [{ field: "password", expected: "a text" }]],
    [{ address: 7, password }, [{ field: "address", expected: "a text" }]],
    [{ ...bodies["sign-in"], hunter2: password }, [{ field: "", expected: both }]],
    [[password], [{ field: "", expected: both }]],
    ["null", [{ field: "", expected: both }]],
  ];
  for (const [body, faults] of wrong) {
    const fields = faults.flatMap((fault) => Object.values(fault).slice(0, 1)).filter((field) => field !== "");
    const heard = await post("sign-in", { body });
    assert.deepEqual(failure(heard), {
      ...{ status: 422, headers: problem },
      body: {
        ...{ title: "The body is not what is needed here.", status: 422, code: "input.invalid", retry: false },
        ...{ fields, faults },
      },
    });
    assert.doesNotMatch(heard.body, /hunter2|horse/);
  }
  for (const address of addresses) {
    assert.equal(codeOf(await post(address, { body: { other: "x" } })), "input.invalid", address);
  }
  assert.deepEqual(calls, []);
});

test("a body that another website can send without asking first is refused", async (t) => {
  const { post, calls } = await signingIn(t);
  for (const address of addresses) {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=a"]) {
      const body = JSON.stringify(bodies[address] ?? {});
      assert.equal(codeOf(await post(address, { type, body })), "request.invalid", `${address} ${type}`);
    }
  }
  assert.deepEqual(calls, []);
});

test("RFC 45 rule 4: where nobody may sign up, each address of a person gets the same refusal", async (t) => {
  for (const signUp of [false, undefined]) {
    const { post, calls } = await signingIn(t, {}, { signUp });
    for (const body of [bodies["sign-up"], { address: "no address" }, { other: 1 }, "{"]) {
      assert.deepEqual(failure(await post("sign-up", { body })), {
        ...{ status: 403, headers: problem },
        body: {
          ...{ title: "Nobody can sign up here. Ask whoever runs the app.", status: 403 },
          ...{ code: "access.denied", retry: false },
        },
      });
    }
    assert.deepEqual(calls, []);
    // A link that was sent before still works.
    assert.equal((await post("finish")).status, 200);
  }
});

test("RFC 45 rules 11 and 19: a refusal of the accounts goes on as it came, and sets no cookie", async (t) => {
  const failed = async () => ({ ok: false, code: "auth.failed" }) as const;
  const ended: unknown[] = [];
  const { post, cookie } = await signingIn(t, {
    accounts: { lookAt: failed, finish: failed, signIn: failed },
    async around(request, run) {
      void request.closed.then(() => ended.push([request.ended()?.name, request.failure]));
      await run();
    },
  });
  const sent = { cookies: [`${cookie}=${older}`], headers: ["Sec-Fetch-Site: same-origin"] };
  const texts = {
    link: "This link does not count, or not any more. Ask for a new one.",
    finish: "This link does not count, or not any more. Ask for a new one.",
    "sign-in": "The address or the password is wrong.",
  };
  for (const address of ["link", "finish", "sign-in"] as const) {
    const body = { title: texts[address], status: 401, code: "auth.failed", retry: false };
    assert.deepEqual(failure(await post(address, sent)), { status: 401, headers: problem401, body }, address);
  }
  // The log and the window hear the code too. The first request opened the app, and the second is surely over by now.
  assert.deepEqual(ended[1], ["sign_up_link", "auth.failed"]);
  const faults = [{ field: "password", expected: "at least 15 characters" }];
  const short = await signingIn(t, {
    accounts: {
      finish: async () => ({ ok: false, code: "input.invalid", message: "Short.", fields: ["password"], faults }),
    },
  });
  assert.deepEqual(failure(await short.post("finish")), {
    ...{ status: 422, headers: problem },
    body: { title: "Short.", status: 422, code: "input.invalid", retry: false, fields: ["password"], faults },
  });
});

test("RFC 45 rule 30: a database that is away gives system.busy at each address, and sets no cookie", async (t) => {
  const reject = () => Promise.reject(away);
  const accounts = {
    askToSignUp: reject,
    askForNewPassword: reject,
    lookAt: reject,
    finish: reject,
    signIn: reject,
    signOut: reject,
  };
  const { post, cookie, reports } = await signingIn(t, { accounts });
  const sent = { cookies: [`${cookie}=${older}`], headers: ["Sec-Fetch-Site: same-origin"] };
  for (const address of addresses) {
    assert.deepEqual(failure(await post(address, sent)), {
      ...{ status: 503, headers: { ...problem, "retry-after": "1" } },
      body: {
        ...{ title: "The app cannot take this request right now. Send it again.", status: 503 },
        ...{ code: "system.busy", retry: true },
      },
    });
  }
  assert.deepEqual(reports, []);
});

test("RFC 45 rule 33: any other error gives system.unexpected, and stands in the report alone", async (t) => {
  const error = new Error(`${password} of ana@example.com`);
  const { post, reports } = await signingIn(t, { accounts: { signIn: () => Promise.reject(error) } });
  const heard = await post("sign-in");
  assert.deepEqual(failure(heard), {
    ...{ status: 500, headers: problem },
    body: { title: "Something went wrong in the app.", status: 500, code: "system.unexpected", retry: false },
  });
  assert.deepEqual(reports, [{ event: "system.unexpected", request: JSON.parse(heard.body).request, error }]);
});

test("RFC 36 rule 10: the other side is told to send its body only when somebody reads it", async (t) => {
  const { port, server } = await signingIn(t, {}, { signUp: false });
  const opened = /\/\.try\/[\w-]+$/m.exec(server.window ?? "")?.[0] ?? assert.fail();
  const cookie = (await fetch(`http://localhost:${port}${opened}`, { redirect: "manual" })).headers.get("set-cookie");
  const heard = async (address: string, body: string) => {
    const head = [`POST /.auth/${address} HTTP/1.1`, `Host: localhost:${port}`, "Connection: close"];
    const type = ["Content-Type: application/json", `Content-Length: ${body.length}`, "Expect: 100-continue"];
    return sendText(port, [...head, ...type, `Cookie: ${cookie?.split(";")[0]}`, "", body].join("\r\n"));
  };
  assert.match(await heard("link", '{"link":"x"}'), /^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 200 /);
  assert.match(await heard("sign-up", '{"address":"x"}'), /^HTTP\/1\.1 403 /);
});

test("RFC 36 rule 38: a sign-in that was broken off sets no cookie, also when it succeeds later", async (t) => {
  const gate = Promise.withResolvers<void>();
  const signIn = async () => {
    await gate.promise;
    return { ok: true, user: "user-ana", secret, known } as const;
  };
  const { post, reports } = await signingIn(t, { accounts: { signIn }, limits: { answer: 50 } });
  const { headers, ...answer } = await post("sign-in");
  gate.resolve();
  await setImmediate();
  assert.deepEqual([codeOf({ headers, ...answer }), headers["set-cookie"]], ["system.busy", undefined]);
  assert.deepEqual(reports, [{ event: "server.broken_off", requests: 1, actions: {} }]);
});
