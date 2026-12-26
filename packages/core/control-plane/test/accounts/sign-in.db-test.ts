// Signing in and out with a password, and who asks, on a server (RFC 45 rules 5, 6, 17, 19, 20, 27 to 33 and 41).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import type { AccountStore } from "@unpublished/contracts";
import { hashOf } from "@unpublished/schema";
import type { Outcome, SignedIn } from "../../src/accounts/accounts.ts";
import { WorkspaceError } from "../../src/find.ts";
import { ana, ben, engine, newSecret, ofAna, ofBen, people, wayThatCanBeCut } from "./support/people.ts";

const failed = { ok: false, code: "auth.failed" };
const away = (error: unknown) => error instanceof WorkspaceError && error.code === "workspace.unavailable";
function secretIn(outcome: Outcome<SignedIn>): string {
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.secret;
}

test(`${engine}: S-033: the right password signs in, each time with a new secret, and the secret says who asks`, async (t) => {
  const { signIn, whoAsks, anaId, benId } = await people(t);
  const first = await signIn(ana, ofAna);
  const second = await signIn("Ana@Example.COM", ofAna);
  const other = await signIn(ben, ofBen);
  assert.deepEqual(
    [first, second, other].map((one) => one.ok && one.user),
    [anaId, anaId, benId],
  );
  const secrets = [first, second, other].map(secretIn);
  assert.equal(new Set(secrets).size, 3);
  const asked = await Promise.all(secrets.map(whoAsks));
  assert.deepEqual(asked, [
    { user: anaId, proven: true },
    { user: anaId, proven: true },
    { user: benId, proven: true },
  ]);
});

test(`${engine}: (S) rule 19: a wrong password, that of somebody else and an unknown address get the same answer`, async (t) => {
  const { signIn, whoAsks, writes, calls } = await people(t);
  const older = secretIn(await signIn(ana, ofAna));
  const [asked, written] = [calls.length, writes()];
  for (const [address, password] of [
    [ana, "wrong"],
    [ana, ofBen],
    [ana, ""],
    ["nobody@example.com", ofAna],
  ] as const) {
    assert.deepEqual(await signIn(address, password, older), failed);
  }
  // The provider was asked each time, also for the unknown address: it makes them take equally long.
  assert.equal(calls.length - asked, 4);
  assert.equal(writes(), written);
  assert.ok(await whoAsks(older), "A sign-in that failed ended the older one.");
});

test(`${engine}: rule 17: a password of more than 512 units fails, and the provider is not asked`, async (t) => {
  const { signIn, calls } = await people(t);
  assert.deepEqual(await signIn(ana, "\u{1f600}".repeat(256)), failed);
  assert.equal(calls.length, 1);
  assert.deepEqual(await signIn(ana, `${"\u{1f600}".repeat(256)}x`), failed);
  assert.equal(calls.length, 1);
});

test(`${engine}: (S) rules 5 and 6: an address is tested as it came, and only then made small`, async (t) => {
  const { signIn, userOf, tables, calls } = await people(t);
  const kim = await tables.addUser("kim@example.com");
  const long = `${"a".repeat(242)}@example.com`; // 254 characters.
  for (const address of [
    ...["\u212Aim@example.com", "\u00e9va@example.com", "", "ana", "@example.com", "ana@example", "ana@example.c"],
    ...[
      ".ana@example.com",
      "ana.@example.com",
      "a..na@example.com",
      "ana@-a.example.com",
      "ana@example.com\n",
      " ana@example.com",
    ],
    `a${long}`,
  ]) {
    const outcome = await signIn(address, ofAna);
    assert.deepEqual(
      outcome,
      {
        ...{ ok: false, code: "input.invalid", message: "This address cannot be used here.", fields: ["address"] },
        faults: [{ field: "address", expected: "an address for mail, such as ana@example.com" }],
      },
      JSON.stringify(address),
    );
    assert.equal(await userOf(address), undefined);
  }
  assert.equal(calls.length, 0);
  assert.equal(await userOf("KIM@example.com"), kim);
  for (const address of [long, "o'neil+x_y-z.a@a-b.example.com", "_@example.com"]) {
    assert.deepEqual(await signIn(address, ofAna), failed, address);
  }
});

test(`${engine}: rule 20: signing in ends the older sign-in of this browser, and none of another one`, async (t) => {
  const { signIn, whoAsks, anaId } = await people(t);
  const [here, elsewhere] = [secretIn(await signIn(ana, ofAna)), secretIn(await signIn(ana, ofAna))];
  const next = secretIn(await signIn(ana, ofAna, here));
  assert.deepEqual(await Promise.all([here, elsewhere, next].map(whoAsks)), [
    undefined,
    { user: anaId, proven: true },
    { user: anaId, proven: true },
  ]);
});

test(`${engine}: (S) rules 20 and 28: signed out on one server, refused by another with the next request`, async (t) => {
  const { signIn, signOut, whoAsks, open, anaId } = await people(t);
  const other = await open();
  const [secret, second] = [secretIn(await signIn(ana, ofAna)), secretIn(await signIn(ana, ofAna))];
  assert.deepEqual(await other.whoAsks(secret), { user: anaId, proven: true });
  await signOut(secret);
  await signOut(secret); // It succeeds also without a sign-in.
  // Closed, unknown and empty: the same. That one ends by the time of the database is tested in `database`.
  const asked = await Promise.all([secret, newSecret(), ""].map((one) => other.whoAsks(one)));
  assert.deepEqual(asked, [undefined, undefined, undefined]);
  assert.deepEqual(await whoAsks(second), { user: anaId, proven: true });
});

test(`${engine}: rule 41: userOf gives the ID of a user`, async (t) => {
  const { userOf, anaId } = await people(t);
  assert.deepEqual([await userOf("ANA@example.com"), await userOf("nobody@example.com")], [anaId, undefined]);
});

test(`${engine}: (S) rule 32: a store that the provider kept throws after its call, and writes nothing`, async (t) => {
  const { open, anaId } = await people(t);
  const kept: AccountStore[] = [];
  const { signIn, whoAsks, tables } = await open(async ({ store }) => {
    kept.push(store);
    return undefined;
  });
  await signIn(ana, ofAna);
  const [store = assert.fail()] = kept;
  const secret = newSecret();
  const later = [
    () => store.userByAddress(ana),
    () => store.makeUser("eve@example.com"),
    () => store.setPassword(anaId, "hash of eve"),
    () => store.makeSignIn(anaId, secret),
  ];
  for (const call of later) {
    await assert.rejects(call, TypeError);
  }
  assert.equal(await whoAsks(secret), undefined);
  assert.equal(await tables.userByAddress("eve@example.com"), undefined);
  assert.deepEqual(await tables.userByAddress(ana), { id: anaId, passwordHash: hashOf(ofAna) });
});

test(`${engine}: (S) rule 33: an error of the store counts, whatever the provider makes of it`, async (t) => {
  const { open, anaId } = await people(t);
  const nobody = "019b0000-0000-7000-8000-000000000009";
  const refused = { code: "database.reference" };
  const hiding = await open(async ({ store }) => {
    await store.makeSignIn(nobody, newSecret()).catch(() => {});
    const secret = newSecret();
    await store.makeSignIn(anaId, secret);
    return secret;
  });
  await assert.rejects(hiding.signIn(ana, ofAna), refused);
  const renaming = await open(({ store }) =>
    store.makeSignIn(nobody, newSecret()).then(
      () => undefined,
      () => Promise.reject(new Error("Something else")),
    ),
  );
  await assert.rejects(renaming.signIn(ana, ofAna), refused);
  const notWaiting = await open(async ({ store }) => {
    store.makeSignIn(nobody, newSecret());
    // Meanwhile that one fails, with nobody waiting for it.
    await assert.rejects(store.makeSignIn(nobody, newSecret()));
    await store.userByAddress(ana);
    store.makeSignIn(nobody, newSecret());
    return undefined;
  });
  await assert.rejects(notWaiting.signIn(ana, ofAna), refused);
});

test(`${engine}: (S) rule 33: of an error of the provider, only the name is told`, async (t) => {
  const { open } = await people(t);
  const { signIn } = await open(async ({ address, password }) => {
    throw new RangeError(`${address} may not use ${password}`, { cause: address });
  });
  await assert.rejects(signIn(ana, ofAna), (error: Error) => {
    assert.equal(error.message, "The provider of core.auth failed with RangeError.");
    const all = inspect(error, { depth: 9, showHidden: true });
    assert.ok(!all.includes(ana) && !all.includes(ofAna), all);
    return true;
  });
});

test(`${engine}: (S) a secret with which the provider made no sign-in signs nobody in`, async (t) => {
  const { open } = await people(t);
  const { signIn } = await open(async () => "a secret that nobody has saved, long enough");
  await assert.rejects(signIn(ana, ofAna), { message: /^The provider of core\.auth gave a secret, but/ });
});

test(`${engine}: (S) rule 30: without a database, nobody is taken for unknown`, async (t) => {
  const { open } = await people(t);
  const { place, cut } = await wayThatCanBeCut(t);
  const { signIn, signOut, whoAsks, userOf } = await open(async ({ store, address }) => {
    await store.userByAddress(address).catch(() => {});
    return undefined;
  }, place);
  assert.deepEqual(await signIn(ana, ofAna), failed);
  cut();
  for (const ask of [
    () => signIn(ana, ofAna),
    () => signOut(newSecret()),
    () => whoAsks(newSecret()),
    () => userOf(ana),
  ]) {
    await assert.rejects(ask, away);
  }
});

test(`${engine}: rule 32: while the provider computes, others get the only connection`, async (t) => {
  const { open, signIn, anaId } = await people(t);
  const secret = secretIn(await signIn(ana, ofAna));
  const [computes, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const narrow = await open(
    async ({ store, address }) => {
      await store.userByAddress(address);
      computes.resolve();
      await goesOn.promise;
      const next = newSecret();
      await store.makeSignIn(anaId, next);
      return next;
    },
    { max: 1 },
  );
  const running = narrow.signIn(ana, ofAna);
  await computes.promise;
  const asked = await Promise.race([
    narrow.whoAsks(secret),
    new Promise((resolve) => setTimeout(resolve, 2000, "It waits.")),
  ]);
  goesOn.resolve();
  assert.deepEqual(asked, { user: anaId, proven: true });
  assert.ok((await running).ok);
});
