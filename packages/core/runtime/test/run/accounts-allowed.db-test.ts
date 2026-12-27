// Whether an app lets people sign up and in at all: by its settings, its provider and where it runs (RFC 45, RFC 47 rule 12).
import assert from "node:assert/strict";
import { test } from "node:test";
import { listening, production } from "../support/example-app.ts";
import { development, get, run } from "../support/started-app.ts";
import { appOf, chosen } from "./support/people-app.ts";
import {
  ana,
  ben,
  browserAt,
  codeFor,
  door,
  known,
  ofAna,
  ofBen,
  placeFor,
  script,
  signedUp,
  signUpOn,
  started,
  unknown,
} from "./support/signing-up.ts";

test("without a provider the app starts, and has no address for signing in", async (t) => {
  const place = await placeFor(t, await appOf({ app: "helpdesk", plugins: [] }));
  const app = await started(t, place);
  const { post } = await browserAt(place.port, app);
  for (const address of ["sign-up", "new-password", "link", "finish", "sign-in", "sign-out"]) {
    assert.deepEqual(await post(`/.auth/${address}`), [404, "request.unknown_address"], address);
  }
});

test("(S) a provider that is installed and not chosen lets nobody in: the app does not start", async (t) => {
  const { app, port, variables } = await placeFor(t, await appOf({ app: "helpdesk", plugins: ["people"] }));
  const { status, stdout, stderr } = await run(t, app, port, { ...development, ...variables, ...signUpOn }).ended;
  assert.deepEqual([status, stdout], [1, ""]);
  assert.match(stderr, /^error plugin\.not_chosen\n/);
});

test("(S) without core.signUp nobody can sign up, and a link that was sent before still works", async (t) => {
  const place = await placeFor(t, await appOf());
  const open = await started(t, place);
  const link = await codeFor(await browserAt(place.port, open), open, ana);
  await open.stop();
  const closed = await started(t, place, {});
  const { post } = await browserAt(place.port, closed);
  const window = closed.output.stderr;
  assert.deepEqual(await post("/.auth/sign-up", { address: ben }), [403, "access.denied"]);
  assert.equal((await post("/.auth/finish", { link, password: ofAna }))[0], 200);
  assert.deepEqual(await post(door), known);
  assert.equal(closed.output.stderr, window); // No mail.
});

test("(S) with core.signUpRole, whoever signs in from then on is a member, and the request alone makes nobody one", async (t) => {
  const place = await placeFor(t, await appOf());
  const { port } = place;
  const first = await started(t, place);
  const old = await browserAt(port, first);
  await signedUp(old, first, ana, ofAna);
  await first.stop();

  const app = await started(t, place, { ...signUpOn, APP__CORE__SIGN_UP_ROLE: "agent" });
  const again = await browserAt(port, app, old.cookies);
  assert.deepEqual(await again.post(door), known, "with the sign-in from before");
  assert.equal((await again.post("/.auth/sign-in", { address: ana, password: ofAna }))[0], 200);
  assert.equal((await again.post(door))[0], 201);

  const browser = await browserAt(port, app);
  const link = await codeFor(browser, app, ben);
  // Nobody chooses the role or the company.
  for (const more of [{ role: "owner" }, { roles: ["owner"] }, { workspace: "acme" }]) {
    const body = { link, password: ofBen, ...more };
    assert.deepEqual((await browser.post("/.auth/finish", body))[1], "input.invalid", JSON.stringify(more));
  }
  assert.deepEqual(await browser.post(door), unknown);
  assert.equal((await browser.post("/.auth/finish", { link, password: ofBen }))[0], 200);
  assert.equal((await browser.post(door))[0], 201);
  await app.stop();

  // Who came in stays, also without the setting. And without core.signUp a stranger still cannot sign up.
  const closed = await started(t, place, { APP__CORE__SIGN_UP_ROLE: "agent" });
  const later = await browserAt(port, closed, browser.cookies);
  assert.deepEqual(await later.post("/.auth/sign-up", { address: "eve@example.com" }), [403, "access.denied"]);
  await closed.stop();
  const without = await started(t, place, {});
  assert.equal((await (await browserAt(port, without, browser.cookies)).post(door))[0], 201);
});

test("while the provider still starts, nobody can sign in", async (t) => {
  const start = `async start() {
    console.log("starting");
    await new Promise((goOn) => process.once("goOn", goOn));
  }`;
  const { app, port, variables } = await placeFor(t, await appOf(chosen, start));
  const running = run(t, app, port, { ...development, ...variables, ...signUpOn }, script);
  await running.said("starting\n");
  const cookies = new Map<string, string>();
  const early = await browserAt(port, running, cookies);
  assert.deepEqual(await early.post("/.auth/sign-in", { address: ana, password: ofAna }), [503, "system.busy"]);
  running.tell("goOn");
  await running.said("helpdesk is running");
  const { post } = await browserAt(port, running, cookies);
  assert.deepEqual(await post("/.auth/sign-in", { address: ana, password: ofAna }), [401, "auth.failed"]);
});

test("(S) RFC 47 rule 12: an app that does not say where it runs is in production: no address for signing in, and no link", async (t) => {
  const { app, port, variables } = await placeFor(t, await appOf());
  const { said, tell, ended } = run(t, app, port, { ...production, ...variables, ...signUpOn }, script);
  await said("helpdesk is running\n");
  const body = JSON.stringify({ address: ana, password: ofAna });
  const headers = { "Content-Type": "application/json", Origin: "https://desk.example.com" };
  const all = ["sign-up", "new-password", "link", "finish", "sign-in", "sign-out"].map((name) => `/.auth/${name}`);
  for (const path of [...all, "/", "/.try", `/.try/${"a".repeat(43)}`]) {
    const answer = await (all.includes(path) ? get(port, path, headers, "POST", body) : get(port, path));
    assert.deepEqual([answer.status, JSON.parse(answer.body).code], [404, "request.unknown_address"], path);
  }
  tell("SIGTERM");
  const { status, stdout, stderr } = await ended;
  // Signing up is open, so the log says it before the app listens.
  const { entry: allowed, rest } = listening(stdout);
  assert.deepEqual([allowed.event, allowed.values], ["security.allowed", { setting: "signUp" }]);
  assert.deepEqual([status, stderr], [0, ""]);
  // One entry for each of the nine requests, and nothing else, such as a link.
  const [running, ...entries] = listening(rest).rest.trimEnd().split("\n");
  assert.equal(running, "helpdesk is running");
  assert.deepEqual(
    entries.map((line) => JSON.parse(line)).map(({ event, level }) => [event, level]),
    Array.from({ length: 9 }, () => ["request.unknown_address", "info"]),
  );
  assert.doesNotMatch(stdout, /\.auth|\.try/u);
});
