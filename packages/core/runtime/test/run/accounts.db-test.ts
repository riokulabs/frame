// People sign up and in, in an app that runs as a process of its own (RFC 45 rules 1 to 4, 13, 14, 22 and 27 to 31, RFC 52).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { accountsOf, openDatabase } from "@unpublished/database";
import { atEnd } from "../support/at-end.ts";
import { listening, production } from "../support/example-app.ts";
import { addressFor, development, freePort, get, isRunning, plainStart, run } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";
import { appOf, chosen } from "./support/people-app.ts";

/** A line on its input stops it like a signal. */
const script = `import { runApp } from "@unpublished/runtime";
  process.stdin.setEncoding("utf8").on("data", (line) => process.emit(line.trim()));
  await runApp(process.argv[1]);`;
const signUpOn = { APP__CORE__SIGN_UP: "true" };
const [ana, ben] = ["ana@example.com", "ben@example.com"];
const [ofAna, ofBen] = ["the password of Ana", "the password of Ben"];

type Place = Pick<Awaited<ReturnType<typeof addressFor>>, "variables" | "name" | "workspaces" | "away"> & {
  readonly app: string;
  readonly port: number;
};
async function placeFor(t: TestContext, app: string): Promise<Place> {
  return { ...(await addressFor(t, app)), app, port: await freePort() };
}

async function started(t: TestContext, place: Place, more: Readonly<Record<string, string>> = signUpOn) {
  const { app, port, variables } = place;
  const running = run(t, app, port, { ...development, ...variables, ...more }, script);
  await running.said("helpdesk is running");
  return {
    ...running,
    async stop() {
      running.tell("SIGTERM");
      assert.equal((await running.ended).status, 0);
    },
  };
}
type App = Pick<ReturnType<typeof run>, "output" | "ended">;

/** Keeps its cookies like a browser, and says from which page it asks. `mails` gives what the window shows after a request. */
async function browserAt(port: number, { output }: App, cookies = new Map<string, string>()) {
  const keep = (set: readonly string[] = []) => {
    for (const one of set) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(one) ?? [];
      value === "" ? cookies.delete(name) : cookies.set(name, value);
    }
  };
  const [link = assert.fail(output.stderr)] = /\/\.try\/\S+/.exec(output.stderr) ?? [];
  keep((await get(port, link, { Cookie: textOf(cookies) })).headers["set-cookie"]);
  async function post(path: string, body: object = {}) {
    const headers = {
      ...{ Cookie: textOf(cookies), Origin: `http://localhost:${port}`, Host: `localhost:${port}` },
      "Content-Type": "application/json",
    };
    const answer = await get(port, path, headers, "POST", JSON.stringify(body));
    keep(answer.headers["set-cookie"]);
    const { data, code } = JSON.parse(answer.body);
    return [answer.status, data ?? code];
  }
  return { post, cookies, signIn: () => cookies.get(`sign-in-${port}`) };
}
const textOf = (cookies: ReadonlyMap<string, string>) =>
  [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
type Browser = Awaited<ReturnType<typeof browserAt>>;

/** What the window shows from here on, once `text` is in it. A process that never shows it ends after its time. */
async function shown({ output, ended }: App, from: number, text: string): Promise<string> {
  let isOver = false;
  ended.then(() => {
    isOver = true;
  });
  while (!output.stderr.includes(text, from)) {
    assert.equal(isOver, false, `It ended without "${text}": ${output.stderr}`);
    await new Promise((goOn) => setImmediate(goOn));
  }
  return output.stderr.slice(from);
}
/** Asks to sign up, and gives the code that the window shows. */
async function codeFor({ post }: Browser, app: App, address: string): Promise<string> {
  const before = app.output.stderr.length;
  assert.deepEqual(await post("/.auth/sign-up", { address }), [200, { sent: true }]);
  const mail = await shown(app, before, "7 days.\n");
  const [, code = assert.fail(mail)] = /^ {2}Your code: ([A-Za-z0-9_-]{43})$/m.exec(mail) ?? [];
  assert.equal(mail, `Mail to ${address}: Sign up for helpdesk\n  Your code: ${code}\n  It counts once, for 7 days.\n`);
  return code;
}
async function signedUp(browser: Browser, app: App, address: string, password: string): Promise<string> {
  const link = await codeFor(browser, app, address);
  const [status, data] = await browser.post("/.auth/finish", { link, password });
  assert.equal(status, 200);
  return data.user;
}
const door = "/api/door";
/** A user who is known and no member yet. */
const known = [404, "workspace.not_found"];
const unknown = [401, "auth.required"];

test("somebody signs up with the code from the window, and is this user until they sign out, also after a new start", async (t) => {
  const place = await placeFor(t, await appOf());
  const { port, name } = place;
  const app = await started(t, place);
  const browser = await browserAt(port, app);
  assert.deepEqual(await browser.post(door), unknown);

  const link = await codeFor(browser, app, ana);
  assert.deepEqual(await browser.post(door), unknown);
  const [status, { user }] = await browser.post("/.auth/finish", { link, password: ofAna });
  assert.equal(status, 200);
  assert.deepEqual(await browser.post(door), known);

  const [{ id: workspace } = assert.fail()] = await place.workspaces();
  const database = await openDatabase({ ...setup, name });
  atEnd(t, () => database.close());
  const member = await addMember(database, workspace, { user, roles: ["agent"], known: ["agent"] });
  assert.equal((await browser.post(door))[0], 201);
  const authors = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("ticket").select("created_by as by").where("workspace_id", "=", workspace), { by: "id" }),
  );
  assert.deepEqual(authors, [{ by: member }]);

  // (S) A code counts once, and a wrong password lets nobody in.
  const other = await browserAt(port, app);
  assert.deepEqual(await other.post("/.auth/finish", { link, password: ofBen }), [401, "auth.failed"]);
  assert.deepEqual(await other.post("/.auth/sign-in", { address: ana, password: ofBen }), [401, "auth.failed"]);
  assert.deepEqual([other.signIn(), await other.post(door)], [undefined, unknown]);
  await app.stop();

  const again = await started(t, place);
  const same = await browserAt(port, again, browser.cookies);
  assert.equal((await same.post(door))[0], 201);
  const stolen = await browserAt(port, again, new Map(same.cookies));
  assert.deepEqual(await same.post("/.auth/sign-out"), [200, { signedOut: true }]);
  assert.deepEqual([same.signIn(), await same.post(door), await stolen.post(door)], [undefined, unknown, unknown]);
  await again.stop();

  // (S) The code is in the window, once. The password is nowhere, and nothing of both is on standard output.
  assert.deepEqual([app.output.stdout, again.output.stdout].map(plainStart), [isRunning, isRunning]);
  assert.equal(app.output.stderr.split(link).length, 2);
  for (const secret of [ofAna, ofBen, browser.signIn() ?? "none", stolen.signIn() ?? assert.fail()]) {
    assert.equal((app.output.stderr + again.output.stderr).includes(secret), false, secret);
  }
});

test("Ben signs in where Ana was signed in: from then on it is Ben, and the old cookie of Ana is worth nothing", async (t) => {
  const place = await placeFor(t, await appOf());
  const app = await started(t, place);
  const browser = await browserAt(place.port, app);
  const benId = await signedUp(browser, app, ben, ofBen);
  await signedUp(browser, app, ana, ofAna);
  const ofAnaBefore = await browserAt(place.port, app, new Map(browser.cookies));
  assert.deepEqual(await browser.post("/.auth/sign-in", { address: ben, password: ofBen }), [200, { user: benId }]);
  assert.deepEqual([await browser.post(door), await ofAnaBefore.post(door)], [known, unknown]);
});

test("(S) an address that is taken gets the same answer, and the window shows no code for it", async (t) => {
  const place = await placeFor(t, await appOf());
  const app = await started(t, place);
  const browser = await browserAt(place.port, app);
  // Not by asking: that counts for this mail too, which goes out once in an hour (RFC 52 rule 13).
  const database = await openDatabase({ ...setup, name: place.name });
  atEnd(t, () => database.close());
  await accountsOf(database).addUser(ana);
  const before = app.output.stderr.length;
  assert.deepEqual(await browser.post("/.auth/sign-up", { address: ana }), [200, { sent: true }]);
  assert.equal(
    await shown(app, before, "nothing.\n"),
    `Mail to ${ana}: You have an account for helpdesk already\n` +
      "  Somebody asked to sign up with this address. If it was you, sign in. If not, do nothing.\n",
  );
});

test("(S) whoever forgot the password chooses a new one with the code from the window, and is signed out elsewhere", async (t) => {
  const place = await placeFor(t, await appOf());
  const app = await started(t, place);
  const [browser, elsewhere] = [await browserAt(place.port, app), await browserAt(place.port, app)];
  const user = await signedUp(elsewhere, app, ana, ofAna);
  const from = app.output.stderr.length;
  // The first is unknown and gets no mail, or it would stand before the one of Ana.
  for (const address of [ben, ana]) {
    assert.deepEqual(await browser.post("/.auth/new-password", { address }), [200, { sent: true }]);
  }
  const mail = await shown(app, from, "as it is.\n");
  const [, link = assert.fail(mail)] = /^ {2}Your code: ([A-Za-z0-9_-]{43})$/m.exec(mail) ?? [];
  assert.equal(
    mail,
    `Mail to ${ana}: Choose a new password for helpdesk\n  Your code: ${link}\n` +
      "  It counts once, for 1 hour. If you did not ask for it, do nothing. Your password stays as it is.\n",
  );
  assert.deepEqual(await elsewhere.post(door), known);

  const before = app.output.stderr.length;
  const [newer, usual] = ["the newer password of Ana", "/.auth/sign-in"];
  assert.deepEqual(await browser.post("/.auth/link", { link }), [200, { for: "new-password", address: ana }]);
  assert.deepEqual(await browser.post("/.auth/finish", { link, password: newer }), [200, { user }]);
  assert.deepEqual([await browser.post(door), await elsewhere.post(door)], [known, unknown]);
  assert.equal(
    await shown(app, before, "password now.\n"),
    `Mail to ${ana}: Your password for helpdesk was changed\n` +
      "  Whoever was signed in with the old one is signed out. If it was not you, ask for a new password now.\n",
  );
  assert.deepEqual(await elsewhere.post(usual, { address: ana, password: ofAna }), [401, "auth.failed"]);
  assert.deepEqual(await elsewhere.post(usual, { address: ana, password: newer }), [200, { user }]);
  for (const secret of [ofAna, newer]) {
    assert.equal((app.output.stdout + app.output.stderr).includes(secret), false);
  }
});

test("(S) S-033.2: after ten wrong passwords everybody else is refused, and Ana still gets in from her own browser", async (t) => {
  const place = await placeFor(t, await appOf());
  const app = await started(t, place);
  const [hers, other] = [await browserAt(place.port, app), await browserAt(place.port, app)];
  await signedUp(hers, app, ana, ofAna);
  for (let time = 0; time < 10; time += 1) {
    const wrong = await other.post("/.auth/sign-in", { address: ana, password: "wrong" });
    assert.deepEqual(wrong, [401, "auth.failed"]);
  }
  const right = { address: ana, password: ofAna };
  assert.deepEqual(await other.post("/.auth/sign-in", right), [429, "limit.exceeded"]);
  await hers.post("/.auth/sign-out");
  assert.equal((await hers.post("/.auth/sign-in", right))[0], 200);
  await app.stop();
});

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

test("while the database is away everybody is told to try again, and the same cookie counts when it is back", async (t) => {
  const place = await placeFor(t, await appOf());
  const app = await started(t, place);
  const browser = await browserAt(place.port, app);
  await signedUp(browser, app, ana, ofAna);
  const busy = [503, "system.busy"];
  place.away(true);
  assert.deepEqual(await browser.post(door), busy);
  assert.deepEqual(await browser.post("/.auth/sign-in", { address: ana, password: ofAna }), busy);
  assert.deepEqual(await browser.post("/.auth/sign-up", { address: ben }), busy);
  assert.deepEqual(await browser.post("/.auth/sign-out"), busy);
  place.away(false);
  // Between two tries, the pool may pause for longer than a caller waits.
  let answer = await browser.post(door);
  for (let tries = 0; tries < 5 && answer[0] === 503; tries += 1) {
    answer = await browser.post(door);
  }
  assert.deepEqual(answer, known);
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
  assert.deepEqual([status, listening(rest).rest, stderr], [0, "helpdesk is running\n", ""]);
});
