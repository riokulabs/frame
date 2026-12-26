// A new password for somebody who has forgotten theirs, on a server (RFC 51 rules 16 to 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { hashOf } from "@unpublished/schema";
import type { AccountMail, Accounts, Outcome } from "../../src/accounts/accounts.ts";
import { ana, ben, type Desk, engine, newSecret, ofAna, ofBen, people, watched } from "./support/people.ts";

const failed = { ok: false, code: "auth.failed" };
const next = "the next password of Ana";
const eve = "eve@example.com";

function linkIn(outcome: Outcome<{ readonly mail?: AccountMail }>): string {
  assert.ok(outcome.ok && outcome.mail?.mail === "new-password", JSON.stringify(outcome));
  return outcome.mail.link;
}
const linkFor = async ({ askForNewPassword }: Pick<Desk, "askForNewPassword">, address = ana) =>
  linkIn(await askForNewPassword(address));
async function signedIn({ signIn }: Pick<Desk, "signIn">, address: string, password: string): Promise<string> {
  const outcome = await signIn(address, password);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.secret;
}

test(`${engine}: S-033.2: a link gives a new password, and ends every other sign-in of this user alone`, async (t) => {
  const accounts = await people(t);
  const { lookAt, finish, whoAsks, signIn, tables, anaId, benId } = accounts;
  const olds = [await signedIn(accounts, ana, ofAna), await signedIn(accounts, ana, ofAna)];
  const ofBens = await signedIn(accounts, ben, ofBen);
  const link = await linkFor(accounts, "Ana@Example.com");
  assert.match(link, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await lookAt(link), { ok: true, for: "new-password", address: ana });

  const done = await finish(link, next);
  assert.ok(done.ok);
  const { secret, known, ...told } = done;
  assert.match(known, /^[A-Za-z0-9_-]{75}$/);
  assert.deepEqual(told, { ok: true, user: anaId, mail: { mail: "password-changed", to: ana } });
  assert.deepEqual(await whoAsks(secret), { user: anaId, proven: true });
  assert.deepEqual(await Promise.all(olds.map(whoAsks)), [undefined, undefined]);
  assert.deepEqual(await signIn(ana, ofAna), failed);
  await signedIn(accounts, ana, next);
  assert.deepEqual(await whoAsks(ofBens), { user: benId, proven: true });
  assert.deepEqual(await tables.userByAddress(ben), { id: benId, passwordHash: hashOf(ofBen) });
});

test(`${engine}: (S) rule 16: an unknown address runs the same statements, and gets no mail`, async (t) => {
  const { open } = await people(t);
  const seen: string[] = [];
  const { askForNewPassword } = await open(undefined, { between: (rows) => watched(rows, (name) => seen.push(name)) });
  assert.deepEqual(await askForNewPassword(eve), { ok: true });
  linkIn(await askForNewPassword(ana));
  assert.deepEqual(seen, ["userByAddress", "putLink", "userByAddress", "putLink"]);
  const { ok, ...refusal } = await askForNewPassword("\u212Aim@example.com");
  assert.deepEqual([ok, "code" in refusal && refusal.code], [false, "input.invalid"]);
});

test(`${engine}: (S) rule 17: a link that was used or replaced gives auth.failed, and one of 14 characters keeps it`, async (t) => {
  const accounts = await people(t);
  const { finish } = accounts;
  const older = await linkFor(accounts);
  const link = await linkFor(accounts);
  assert.deepEqual(await finish(older, next), failed);
  const short = await finish(link, "x".repeat(14));
  assert.deepEqual([short.ok, "code" in short && short.code], [false, "input.invalid"]);
  assert.deepEqual(accounts.hashed, []);
  assert.ok((await finish(link, next)).ok);
  assert.deepEqual(await finish(link, "another password of Ana"), failed);
  // The hash is made of the password alone, without a store and without an address (rule 19).
  assert.deepEqual(accounts.hashed, [{ password: next }]);
  await signedIn(accounts, ana, next);
});

test(`${engine}: (S) a link to sign up changes no password, and one for a password makes no user`, async (t) => {
  const accounts = await people(t);
  const { askToSignUp, finish, tables, userOf, signIn } = accounts;
  const asked = await askToSignUp(eve);
  assert.ok(asked.ok && asked.mail?.mail === "sign-up");
  const eveId = await tables.addUser(eve);
  await tables.setPassword(eveId, "the hash of Eve");
  assert.deepEqual(await finish(asked.mail.link, next), failed);
  assert.deepEqual(await tables.userByAddress(eve), { id: eveId, passwordHash: "the hash of Eve" });

  const link = newSecret();
  await tables.putLink({ kind: "new-password", address: "nobody@example.com" }, link);
  assert.deepEqual(await finish(link, next), failed);
  assert.equal(await userOf("nobody@example.com"), undefined);
  assert.deepEqual(await signIn("nobody@example.com", next), failed);
});

test(`${engine}: rule 20 of RFC 45: the sign-in of somebody else in this browser ends too`, async (t) => {
  const accounts = await people(t);
  const ofBens = await signedIn(accounts, ben, ofBen);
  assert.ok((await accounts.finish(await linkFor(accounts), next, ofBens)).ok);
  assert.equal(await accounts.whoAsks(ofBens), undefined);
});

test(`${engine}: (S) rule 17: cut off after any statement, the old password and the link still count`, async (t) => {
  const accounts = await people(t);
  const older = await signedIn(accounts, ana, ofAna);
  const link = await linkFor(accounts);
  const statements = ["useLink", "userByAddress", "setPassword", "removeSignInsOf", "removeSignIn", "addSignIn"];
  const seen: string[] = [];
  for (const last of statements) {
    const cut = new Error("Cut off.");
    const { finish } = await accounts.open(undefined, {
      between: (rows) =>
        watched(rows, (name) => {
          seen.push(name);
          if (name === last) {
            throw cut;
          }
        }),
    });
    await assert.rejects(finish(link, next, older), cut, last);
    assert.deepEqual(await accounts.whoAsks(older), { user: accounts.anaId, proven: true }, last);
    assert.deepEqual(await accounts.signIn(ana, next), failed, last);
    await signedIn(accounts, ana, ofAna);
  }
  assert.deepEqual(seen.slice(-statements.length), statements);
  assert.ok((await accounts.finish(link, next)).ok);
});

test(`${engine}: (S) rule 18: a sign-in that tested the old password does not outlive the new one`, async (t) => {
  const accounts = await people(t);
  const link = await linkFor(accounts);
  // The sign-in stops where it has compared the hash. Without the lock, the new password would pass it there.
  let changing: ReturnType<Accounts["finish"]> | undefined;
  const slow = await accounts.open(undefined, {
    between: (rows) =>
      watched(rows, async (name) => {
        if (name === "lockPassword") {
          changing = accounts.finish(link, next);
          await Promise.race([changing, new Promise((resolve) => setTimeout(resolve, 300))]);
        }
      }),
  });
  const old = await signedIn(slow, ana, ofAna);
  const changed = await changing;
  assert.ok(changed?.ok);
  assert.deepEqual(
    [await accounts.whoAsks(old), await accounts.whoAsks(changed.secret)],
    [undefined, { user: accounts.anaId, proven: true }],
  );
});

test(`${engine}: (S) rule 18: a password that was replaced after it was tested signs nobody in, and is not saved again`, async (t) => {
  const accounts = await people(t);
  const { open, tables, anaId } = accounts;
  const made: string[] = [];
  const late = await open(async ({ store, address }) => {
    await store.userByAddress(address);
    await tables.setPassword(anaId, hashOf(next));
    const secret = newSecret();
    made.push(secret);
    await store.makeSignIn(anaId, secret);
    return secret;
  });
  assert.deepEqual(await late.signIn(ana, ofAna), failed);
  assert.deepEqual(await Promise.all(made.map(accounts.whoAsks)), [undefined]);

  // A provider that saves the old password anew, in another form.
  const saving = await open(async ({ store, address }) => {
    await store.userByAddress(address);
    await tables.setPassword(anaId, hashOf("the third password of Ana"));
    await store.setPassword(anaId, hashOf(ofAna));
    return undefined;
  });
  assert.deepEqual(await saving.signIn(ana, ofAna), failed);
  assert.equal((await tables.userByAddress(ana))?.passwordHash, hashOf("the third password of Ana"));
});

test(`${engine}: (S) rule 18: at the same moment on two servers, only the new sign-in is left, 100 times`, async (t) => {
  const accounts = await people(t);
  // More of them fail and ask here than the limits of RFC 52 allow.
  const other = await accounts.open(undefined, {
    triesBetween: (tries) => ({ ...tries, countTries: async () => 0 }),
  });
  let password = ofAna;
  for (let round = 0; round < 100; round += 1) {
    const link = await linkFor(other);
    const following = `password number ${round} of Ana`;
    const [old, changed] = await Promise.all([other.signIn(ana, password), accounts.finish(link, following)]);
    assert.ok(changed.ok);
    if (old.ok) {
      assert.equal(await accounts.whoAsks(old.secret), undefined, `round ${round}`);
    } else {
      assert.deepEqual(old, failed);
    }
    assert.deepEqual(await accounts.whoAsks(changed.secret), { user: accounts.anaId, proven: true });
    password = following;
  }
});

test(`${engine}: (S) rule 17: of one link twice at the same moment, one counts, and the password is its own`, async (t) => {
  const accounts = await people(t);
  // It asks more often than the limits of RFC 52 allow.
  const other = await accounts.open(undefined, {
    triesBetween: (tries) => ({ ...tries, countTries: async () => 0 }),
  });
  for (let round = 0; round < 25; round += 1) {
    const link = await linkFor(other);
    const passwords = [`the first of round ${round}`, `the second of round ${round}`];
    const outcomes = await Promise.all(
      [accounts, other].map(({ finish }, index) => finish(link, passwords[index] ?? assert.fail())),
    );
    const winner = outcomes.findIndex(({ ok }) => ok);
    assert.deepEqual(outcomes[1 - winner], failed);
    await signedIn(accounts, ana, passwords[winner] ?? assert.fail());
  }
});

test(`${engine}: (S) rule 19: a provider that fails or gives no hash changes nothing, and tells no secret`, async (t) => {
  const accounts = await people(t);
  const link = await linkFor(accounts);
  const hashes: ((call: { password: string }) => Promise<string>)[] = [
    async ({ password }) => {
      throw new RangeError(`${password} ${link}`);
    },
    async () => "",
    async ({ password }) => password,
    async () => undefined as unknown as string,
    // Too long for its column, so the database refuses it, and says so with the value.
    async ({ password }) => `${password} ${link}`.repeat(9),
  ];
  for (const hash of hashes) {
    const { finish } = await accounts.open(undefined, { hash });
    await assert.rejects(finish(link, next), (error) => {
      const all = inspect(error, { depth: 9, showHidden: true });
      assert.deepEqual(
        [ana, next, link].filter((secret) => all.includes(secret)),
        [],
      );
      return true;
    });
  }
  assert.ok((await accounts.lookAt(link)).ok);
  await signedIn(accounts, ana, ofAna);
});
