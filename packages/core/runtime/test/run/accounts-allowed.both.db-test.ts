// Whether an app lets people sign up and in at all: by its settings, its provider and where it runs (RFC 45, RFC 47 rule 12).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listening, production } from "../support/example-app.ts";
import { development, get, run } from "../support/started-app.ts";
import { appOf } from "./support/people-app.ts";
import {
  ana,
  ben,
  browserAt,
  codeFor,
  door,
  known,
  ofAna,
  placeFor,
  script,
  signUpOn,
  started,
} from "./support/signing-up.ts";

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
  const lines = listening(rest).rest.trimEnd().split("\n");
  assert.deepEqual(
    lines.filter((line) => !line.startsWith("{")),
    ["helpdesk is running"],
  );
  const entries = lines.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  assert.deepEqual(
    entries.map(({ event, level }) => [event, level]).filter(([event]) => !/^(?:start|app|stop)\./u.test(event)),
    Array.from({ length: 9 }, () => ["request.unknown_address", "info"]),
  );
  assert.doesNotMatch(stdout, /\.auth|\.try/u);
});
