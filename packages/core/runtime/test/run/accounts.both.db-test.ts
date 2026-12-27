// People sign up and in, in an app that runs as a process of its own (RFC 45 rules 1 to 4, 13, 14, 22 and 27 to 31, RFC 52).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { get } from "../support/started-app.ts";
import { appOf } from "./support/people-app.ts";
import {
  ana,
  ben,
  browserAt,
  door,
  known,
  ofAna,
  ofBen,
  placeFor,
  signedUp,
  signUpOn,
  started,
  textOf,
  unknown,
} from "./support/signing-up.ts";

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

test("(S) a page of an address that is named signs in and saves, and one of another address neither saves nor reads", async (t) => {
  const place = await placeFor(t, await appOf());
  const named = "http://localhost:5173";
  const app = await started(t, place, {
    ...signUpOn,
    APP__CORE__SIGN_UP_ROLE: "agent",
    APP__CORE__ALLOW_ORIGINS: JSON.stringify([named]),
  });
  const page = await browserAt(place.port, app, new Map(), named);
  await signedUp(page, app, ana, ofAna);
  assert.equal((await page.post(door))[0], 201);
  // The browser of Ana opens another page. It brings her cookies along.
  const ask = (origin: string) => {
    const headers = { Cookie: textOf(page.cookies), Origin: origin, Host: `localhost:${place.port}` };
    return get(place.port, door, { ...headers, "Content-Type": "application/json" }, "POST", "{}");
  };
  const mayRead = async (origin: string) => {
    const { status, headers } = await ask(origin);
    return [status, headers["access-control-allow-origin"], headers["access-control-allow-credentials"]];
  };
  assert.deepEqual(await mayRead(named), [201, named, "true"]);
  assert.deepEqual(await mayRead("http://localhost:5174"), [200, undefined, undefined]); // Only that the app is ready.
  await app.stop();
});
