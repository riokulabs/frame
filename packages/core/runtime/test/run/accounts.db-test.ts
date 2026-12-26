// People sign up and in, in an app that runs as a process of its own (RFC 45 rules 1 to 4, 13, 14, 22 and 27 to 31, RFC 52).
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { accountsOf, openDatabase } from "@unpublished/database";
import { atEnd } from "../support/at-end.ts";
import { isRunning, plainStart } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";
import { appOf } from "./support/people-app.ts";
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
  shown,
  signedUp,
  started,
  unknown,
} from "./support/signing-up.ts";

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
