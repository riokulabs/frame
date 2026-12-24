// Who gets a place to have a password tested, on a server (RFC 52 rule 18).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { From } from "../../src/accounts/accounts.ts";
import { aboutOf } from "../../src/accounts/limits.ts";
import { ana, ben, engine, home, keys, ofAna, ofBen, people } from "./support/people.ts";

const failed = { ok: false, code: "auth.failed" };
const limited = { ok: false, code: "limit.exceeded" };
const next = "a new password of Ana";

/** A provider whose answers wait until the test lets them go. */
function held() {
  const goesOn = Promise.withResolvers<void>();
  let count = 0;
  const waiting: { count: number; reached: () => void }[] = [];
  return {
    letGo: goesOn.resolve,
    async hold() {
      count += 1;
      for (const one of waiting.filter((other) => other.count === count)) {
        one.reached();
      }
      await goesOn.promise;
    },
    /** Until so many are at work. */
    begun: (many: number) =>
      count >= many ? undefined : new Promise<void>((reached) => waiting.push({ count: many, reached })),
  };
}

test(`${engine}: (S) rule 18: the fourth for one address is busy and not counted, also with a right password, from a known browser and with a link`, async (t) => {
  const first = await people(t);
  const signedIn = await first.signIn(ana, ofAna);
  assert.ok(signedIn.ok);
  const known: From = { ...home, known: signedIn.known };
  const asked = await first.askForNewPassword(ana);
  assert.ok(asked.ok && asked.mail?.mail === "new-password");
  const { hold, letGo, begun } = held();
  const desk = await first.open(async () => {
    await hold();
    return undefined;
  });
  const elsewhere = (index: number): From => ({ sender: `203.0.113.${index}` });
  const running = [1, 2, 3].map((index) => desk.signIn(ana, "wrong", undefined, elsewhere(index)));
  await begun(3);
  const busy = { ok: false, code: "system.busy" };
  assert.deepEqual(await desk.signIn(ana, ofAna, undefined, elsewhere(4)), busy);
  assert.deepEqual(await desk.signIn(ana, ofAna, undefined, known), busy);
  assert.deepEqual(await desk.finish(asked.mail.link, next, undefined, elsewhere(5)), busy);
  const counted = async (count: string, value: string) =>
    first.tries.countTries(await aboutOf(keys.tries, count, value));
  assert.deepEqual([await counted("account", ana), await counted("network", "203.0.113.4")], [3, 0]);
  letGo();
  assert.deepEqual(await Promise.all(running), [failed, failed, failed]);
  // The link was not used up.
  assert.ok((await desk.finish(asked.mail.link, next)).ok);
});

test(`${engine}: (S) rule 18: the eleventh from one sender is busy, and whoever is at a limit takes no place`, async (t) => {
  const first = await people(t);
  for (let time = 0; time < 10; time += 1) {
    assert.deepEqual(await first.signIn(ana, "wrong"), failed);
  }
  const { hold, letGo, begun } = held();
  const desk = await first.open(async () => {
    await hold();
    return undefined;
  });
  const running = Array.from({ length: 10 }, (_, index) => desk.signIn(`somebody${index}@example.com`, "wrong"));
  await begun(3);
  // Until the last of them has its rows, and so stands in line.
  const about = await aboutOf(keys.tries, "network", home.sender);
  while ((await first.tries.countTries(about)) < 20) {
    await setImmediate();
  }
  await setImmediate();
  assert.deepEqual(await desk.signIn(ana, ofAna), limited);
  assert.deepEqual(await desk.signIn(ben, ofBen), { ok: false, code: "system.busy" });
  assert.equal(await first.tries.countTries(about), 20);
  letGo();
  assert.equal((await Promise.all(running)).length, 10);
});
