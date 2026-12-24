// Whoever guesses passwords is stopped, and the owner still gets in (S-033.2, RFC 52 rules 2 to 4 and 6 to 11).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Tries } from "@unpublished/database";
import { hashOf } from "@unpublished/schema";
import { type From, removeEndedTries } from "../../src/accounts/accounts.ts";
import { newKnown } from "../../src/accounts/known.ts";
import { aboutOf } from "../../src/accounts/limits.ts";
import {
  ana,
  ben,
  type Desk,
  engine,
  home,
  keys,
  newSecret,
  ofAna,
  ofBen,
  people,
  wayThatCanBeCut,
} from "./support/people.ts";

const [failed, limited] = [
  { ok: false, code: "auth.failed" },
  { ok: false, code: "limit.exceeded" },
];
const next = "a new password of Ana";
type Signing = Pick<Desk, "signIn">;

async function fails({ signIn }: Signing, times: number, address = ana, from: From = home) {
  for (let time = 0; time < times; time += 1) {
    assert.deepEqual(await signIn(address, "wrong", undefined, from), failed, `${address} ${time}`);
  }
}
/** Signs somebody in, and gives what their browser then has. */
async function knownOf({ signIn }: Signing, address = ana, password = ofAna): Promise<From> {
  const outcome = await signIn(address, password);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return { ...home, known: outcome.known };
}
const at = (known: string | undefined): From => ({ ...home, ...(known !== undefined && { known }) });

/** Lets the time of all tries pass, by the clock of the database. */
function passing() {
  const rows = new Map<string, string>();
  const lengths = new Set<number>();
  let own: Tries | undefined;
  return {
    lengths,
    between: (tries: Tries): Tries => {
      own = tries;
      return {
        ...tries,
        addTry: async (about, seconds) => {
          const id = await tries.addTry(about, seconds);
          rows.set(id, about);
          lengths.add(seconds);
          return id;
        },
      };
    },
    async pass() {
      for (const [id, about] of rows) {
        await own?.removeTry(id);
        await own?.addTry(about, -1);
      }
    },
  };
}

test(`${engine}: (S) rule 8: the tenth failure for an address is heard, the eleventh try is refused, with and without an account, and again after 15 minutes`, async (t) => {
  const { open } = await people(t);
  const { lengths, between, pass } = passing();
  const desk = await open(undefined, { triesBetween: between });
  for (const [address, other] of [
    [ana, "Ana@Example.com"],
    ["nobody@example.com", "NOBODY@example.com"],
  ] as const) {
    await fails(desk, 5, address);
    await fails(desk, 5, other);
    const tested = desk.calls.length;
    for (const password of [ofAna, "wrong", "x".repeat(513)]) {
      assert.deepEqual(await desk.signIn(address, password), limited);
    }
    assert.equal(desk.calls.length, tested, "A password was tested.");
  }
  assert.ok((await desk.signIn(ben, ofBen)).ok);
  assert.deepEqual([...lengths], [900]);
  await pass();
  assert.ok((await desk.signIn(ana, ofAna)).ok);
});

test(`${engine}: (S) rules 2 and 4: a sender has 100 failures, whatever the address, and each network of 64 bits its own`, async (t) => {
  const { open } = await people(t);
  const { between, pass } = passing();
  const desk = await open(undefined, { triesBetween: between });
  const from = (sender: string): From => ({ sender });
  for (let time = 0; time < 100; time += 1) {
    await fails(desk, 1, `somebody${time}@example.com`, from(`2001:db8:0:7::${time}`));
  }
  const tested = desk.calls.length;
  // The same answer as for an account that is closed, so nobody learns which one it is.
  assert.deepEqual(await desk.signIn(ana, ofAna, undefined, from("2001:db8:0:7:ffff::1")), limited);
  assert.equal(desk.calls.length, tested);
  assert.ok((await desk.signIn(ana, ofAna, undefined, from("2001:db8:0:8::1"))).ok);
  await pass();
  assert.ok((await desk.signIn(ana, ofAna, undefined, from("2001:db8:0:7::1"))).ok);
});

test(`${engine}: rule 2: core.failuresPerNetwork says how many failures a sender has`, async (t) => {
  const { open } = await people(t);
  const desk = await open(undefined, { failuresPerNetwork: 2 });
  await fails(desk, 1);
  await fails(desk, 1, ben);
  assert.deepEqual(await desk.signIn(ana, ofAna), limited);
});

test(`${engine}: (S) rule 3: of 40 at once on two servers, at most 10 passwords are tested`, async (t) => {
  const { open } = await people(t);
  const servers = [await open(undefined, { max: 10 }), await open(undefined, { max: 10 })];
  /** Again while no place is free (rule 18). Otherwise the places alone would keep most of them out. */
  const insist = async ({ signIn }: Signing) => {
    let outcome = await signIn(ana, "wrong");
    while (!outcome.ok && outcome.code === "system.busy") {
      outcome = await signIn(ana, "wrong");
    }
  };
  await Promise.all(Array.from({ length: 20 }, () => servers.map(insist)).flat());
  const tested = servers.reduce((sum, { calls }) => sum + calls.length, 0);
  assert.ok(tested <= 10, `${tested}`);
});

test(`${engine}: (S) rule 9: a right password takes back its own tries, and earlier failures stay`, async (t) => {
  const desk = await people(t);
  await fails(desk, 9);
  assert.ok((await desk.signIn(ana, ofAna)).ok);
  assert.ok((await desk.signIn(ana, ofAna)).ok);
  await fails(desk, 1);
  assert.deepEqual(await desk.signIn(ana, ofAna), limited);
  assert.equal(await desk.tries.countTries(await aboutOf(keys.tries, "network", home.sender)), 10);
});

test(`${engine}: (S) rule 9: a try counts while its password is tested, so it does if the process dies then`, async (t) => {
  const { open, tries } = await people(t);
  const goesOn = Promise.withResolvers<undefined>();
  const begun = Promise.withResolvers<void>();
  const { signIn } = await open(() => {
    begun.resolve();
    return goesOn.promise;
  });
  const running = signIn(ana, ofAna);
  await begun.promise;
  assert.equal(await tries.countTries(await aboutOf(keys.tries, "account", ana)), 1);
  goesOn.resolve(undefined);
  await running;
});

test(`${engine}: (S) rules 8 and 11: a known browser gets in while the account is closed, and has ten failures of its own`, async (t) => {
  const desk = await people(t);
  const [first, second] = [await knownOf(desk), await knownOf(desk)];
  await fails(desk, 10);
  assert.deepEqual(await desk.signIn(ana, ofAna), limited);
  assert.ok((await desk.signIn(ana, ofAna, undefined, first)).ok);
  await fails(desk, 10, ana, first);
  assert.deepEqual(await desk.signIn(ana, ofAna, undefined, first), limited);
  assert.ok((await desk.signIn(ana, ofAna, undefined, second)).ok);
});

test(`${engine}: (S) rule 8: the failures of a known browser do not count for the address or the sender`, async (t) => {
  const desk = await people(t);
  await fails(desk, 10, ana, await knownOf(desk));
  assert.ok((await desk.signIn(ana, ofAna)).ok);
  assert.equal(await desk.tries.countTries(await aboutOf(keys.tries, "network", home.sender)), 0);
});

test(`${engine}: (S) rule 11: the cookie for another address, one with a changed byte and one that ended are not known`, async (t) => {
  const desk = await people(t);
  const { known = "" } = await knownOf(desk);
  const ofBens = await knownOf(desk, ben, ofBen);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - 91 * 24 * 60 * 60 * 1000 });
  const over = await newKnown(keys.known, ana, hashOf(ofAna));
  t.mock.timers.reset();
  await fails(desk, 10);
  for (const from of [ofBens, at(`${known[0] === "A" ? "B" : "A"}${known.slice(1)}`), at(over), at("")]) {
    assert.deepEqual(await desk.signIn(ana, ofAna, undefined, from), limited);
  }
  assert.ok((await desk.signIn(ana, ofAna, undefined, at(known))).ok);
});

test(`${engine}: (S) S-033.2: a new password lets the owner in while the account is closed, and only that browser is known`, async (t) => {
  const desk = await people(t);
  const older = await Promise.all(Array.from({ length: 1000 }, () => newKnown(keys.known, ana, hashOf(ofAna))));
  await fails(desk, 10);
  assert.ok((await desk.signIn(ana, ofAna, undefined, at(older[0]))).ok);
  const asked = await desk.askForNewPassword(ana);
  assert.ok(asked.ok && asked.mail?.mail === "new-password");
  const changed = await desk.finish(asked.mail.link, next);
  assert.ok(changed.ok);
  const tested = desk.calls.length;
  for (const known of older) {
    assert.deepEqual(await desk.signIn(ana, next, undefined, at(known)), limited);
  }
  assert.equal(desk.calls.length, tested);
  assert.ok((await desk.signIn(ana, next, undefined, at(changed.known))).ok);
});

test(`${engine}: rule 10: whoever signed up is known, and so is somebody whose hash the provider replaced`, async (t) => {
  const { open } = await people(t);
  const desk = await open(async ({ store, address, password }) => {
    const user = await store.userByAddress(address);
    if (user === undefined || !user.passwordHash?.endsWith(hashOf(password))) {
      return undefined;
    }
    await store.setPassword(user.id, `newer ${hashOf(password)}`);
    const secret = newSecret();
    await store.makeSignIn(user.id, secret);
    return secret;
  });
  const [eve, ofEve] = ["eve@example.com", "the password of Eve"];
  const asked = await desk.askToSignUp(eve);
  assert.ok(asked.ok && asked.mail.mail === "sign-up");
  const signedUp = await desk.finish(asked.mail.link, ofEve);
  assert.ok(signedUp.ok);
  await fails(desk, 10, eve);
  const again = await desk.signIn(eve, ofEve, undefined, at(signedUp.known));
  assert.ok(again.ok);
  assert.deepEqual(await desk.signIn(eve, ofEve, undefined, at(signedUp.known)), limited);
  assert.ok((await desk.signIn(eve, ofEve, undefined, at(again.known))).ok);
});

test(`${engine}: (S) rule 7: without a database, no password is tested`, async (t) => {
  const { open } = await people(t);
  const { place, cut } = await wayThatCanBeCut(t);
  const desk = await open(undefined, place);
  cut();
  await assert.rejects(desk.signIn(ana, ofAna), { code: "workspace.unavailable" });
  assert.equal(desk.calls.length, 0);
});

test(`${engine}: rule 6: once a minute, the tries that ended go, and an error ends nothing`, async (t) => {
  const { tries } = await people(t);
  const about = "x".repeat(43);
  await tries.addTry(about, -1);
  await tries.addTry(about, 900);
  const removed: number[] = [];
  const asked: number[] = [];
  t.mock.timers.enable({ apis: ["setInterval"] });
  removeEndedTries({
    ...tries,
    removeEndedTries: async (most) => {
      asked.push(most);
      if (asked.length === 1) {
        throw new Error("The database is away.");
      }
      const count = await tries.removeEndedTries(most);
      removed.push(count);
      return count;
    },
  });
  t.mock.timers.tick(59_999);
  assert.deepEqual(asked, []);
  t.mock.timers.tick(1);
  await setImmediate();
  t.mock.timers.tick(60_000);
  while (removed.length === 0) {
    await setImmediate();
  }
  assert.deepEqual([asked, removed, await tries.countTries(about)], [[10_000, 10_000], [1], 1]);
});
