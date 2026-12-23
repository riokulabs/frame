// Signing up with an address, a link and a password, on a server (RFC 45 rules 5 to 12, 15 to 17 and 36).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import type { AccountRows } from "@unpublished/database";
import type { AccountMail, Accounts, Outcome } from "../../src/accounts/accounts.ts";
import { ana, engine, newSecret, ofAna, people } from "./support/people.ts";

const failed = { ok: false, code: "auth.failed" };
const eve = "eve@example.com";
const ofEve = "the password of Eve";

function linkIn(outcome: Outcome<{ readonly mail: AccountMail }>): string {
  assert.ok(outcome.ok && outcome.mail.link !== undefined, JSON.stringify(outcome));
  return outcome.mail.link;
}
const linkFor = async ({ askToSignUp }: Pick<Accounts, "askToSignUp">, address = eve) =>
  linkIn(await askToSignUp(address));

test(`${engine}: S-033: an address, a link and a password make a user, who is signed in`, async (t) => {
  const { askToSignUp, lookAt, finish, signIn, whoAsks, userOf } = await people(t);
  const asked = await askToSignUp("Eve@Example.com");
  const link = linkIn(asked);
  assert.match(link, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(asked, { ok: true, mail: { to: eve, link } });
  // Looking changes nothing, however often.
  for (const _ of [1, 2]) {
    assert.deepEqual(await lookAt(link), { ok: true, for: "sign-up", address: eve });
  }
  assert.equal(await userOf(eve), undefined);

  const done = await finish(link, ofEve);
  assert.ok(done.ok);
  assert.equal(await userOf(eve), done.user);
  assert.deepEqual(await whoAsks(done.secret), { user: done.user });
  const again = await signIn(eve, ofEve);
  assert.equal(again.ok && again.user, done.user);
});

test(`${engine}: (S) rule 12: a taken address gets the same answer, and only its mail has no link`, async (t) => {
  const { askToSignUp, writes, userOf, anaId } = await people(t);
  const before = writes();
  assert.deepEqual(await askToSignUp("Ana@example.com"), { ok: true, mail: { to: ana } });
  const forTaken = writes() - before;
  linkIn(await askToSignUp(eve));
  assert.deepEqual([forTaken, writes() - before], [1, 2]);
  assert.equal(await userOf(ana), anaId);
});

test(`${engine}: rule 12: for a taken address, the same statements are run`, async (t) => {
  const { open } = await people(t);
  const seen: string[] = [];
  const { askToSignUp } = await open(undefined, { between: (rows) => watched(rows, (name) => seen.push(name)) });
  await askToSignUp(ana);
  await askToSignUp(eve);
  assert.deepEqual(seen, ["userByAddress", "putLink", "userByAddress", "putLink"]);
});

/** Calls `after` when a statement is through. */
function watched(rows: AccountRows, after: (name: string) => unknown): AccountRows {
  const entries = Object.entries(rows).map(([name, run]: [string, (...given: never[]) => Promise<unknown>]) => [
    name,
    async (...given: never[]) => {
      const answer = await run(...given);
      after(name);
      return answer;
    },
  ]);
  return Object.fromEntries(entries);
}

test(`${engine}: (S) rules 5 and 6: an address that cannot be used is refused as it came`, async (t) => {
  const { askToSignUp, writes } = await people(t);
  const before = writes();
  for (const address of ["\u212Aim@example.com", "\u00e9va@example.com", "eve", ""]) {
    const { ok, ...refusal } = await askToSignUp(address);
    assert.deepEqual([ok, "code" in refusal && refusal.code], [false, "input.invalid"]);
    assert.ok(address === "" || !JSON.stringify(refusal).includes(address));
  }
  assert.equal(writes(), before);
});

test(`${engine}: rule 17: a password has 15 characters at least and 512 units at most, and the link stays good`, async (t) => {
  const accounts = await people(t);
  const link = await linkFor(accounts);
  for (const password of ["", "x".repeat(14), "\u{1f600}".repeat(14), "x".repeat(513), `${"\u{1f600}".repeat(256)}x`]) {
    assert.deepEqual(await accounts.finish(link, password), {
      ...{ ok: false, code: "input.invalid", message: "This password cannot be used.", fields: ["password"] },
      faults: [{ field: "password", expected: "at least 15 characters, and at most 512" }],
    });
  }
  assert.equal(accounts.calls.length, 0);
  assert.ok((await accounts.finish(link, "x".repeat(15))).ok);
  for (const [index, password] of ["\u{1f600}".repeat(15), "x".repeat(512), "\u{1f600}".repeat(256)].entries()) {
    assert.ok((await accounts.finish(await linkFor(accounts, `fits${index}@example.com`), password)).ok);
  }
});

test(`${engine}: (S) rules 8 and 11: a link that is unknown, used or replaced gives the same answer`, async (t) => {
  const accounts = await people(t);
  const used = await linkFor(accounts, "used@example.com");
  assert.ok((await accounts.finish(used, ofEve)).ok);
  const replaced = await linkFor(accounts);
  const newest = await linkFor(accounts);
  // One that is too old is not found either, by the time of the database. That is tested in `database`.
  for (const link of [newSecret(), "", used, replaced]) {
    assert.deepEqual([await accounts.lookAt(link), await accounts.finish(link, ofEve)], [failed, failed]);
  }
  assert.ok((await accounts.finish(newest, ofEve)).ok);
});

test(`${engine}: (S) rule 16: whoever asks for the address of somebody else keeps them from nothing`, async (t) => {
  const accounts = await people(t);
  const ofBen = await linkFor(accounts);
  assert.equal(await accounts.userOf(eve), undefined);
  const ofEveHerself = await linkFor(accounts);
  assert.deepEqual(await accounts.finish(ofBen, "a password of Ben"), failed);
  assert.equal(await accounts.userOf(eve), undefined);
  assert.ok((await accounts.finish(ofEveHerself, ofEve)).ok);
  assert.deepEqual(await accounts.signIn(eve, "a password of Ben"), failed);
});

test(`${engine}: (S) rules 10 and 16: the address got a user after the mail: refused, and nothing is changed`, async (t) => {
  const accounts = await people(t);
  const { finish, tables, signIn, whoAsks, lookAt } = accounts;
  const older = await signIn(ana, ofAna);
  assert.ok(older.ok);
  const link = await linkFor(accounts);
  const user = await tables.addUser(eve);
  await tables.setPassword(user, "hash of the first password");
  // The second provider does not look first, so the table itself has to refuse.
  const blind = await accounts.open(undefined, {
    signUp: async ({ store, address }) => {
      await store.makeUser(address).catch(() => {});
      return undefined;
    },
  });
  for (const one of [finish, blind.finish]) {
    assert.deepEqual(await one(link, ofEve, older.secret), failed);
  }
  assert.deepEqual(await tables.userByAddress(eve), { id: user, passwordHash: "hash of the first password" });
  assert.ok(await whoAsks(older.secret), "An attempt that failed ended the older sign-in.");
  assert.ok((await lookAt(link)).ok);
});

test(`${engine}: rule 20: signing up ends the older sign-in of this browser`, async (t) => {
  const accounts = await people(t);
  const older = await accounts.signIn(ana, ofAna);
  assert.ok(older.ok);
  assert.ok((await accounts.finish(await linkFor(accounts), ofEve, older.secret)).ok);
  assert.equal(await accounts.whoAsks(older.secret), undefined);
});

test(`${engine}: (S) rule 16: cut off after any statement, nothing is there, and the link works`, async (t) => {
  const accounts = await people(t);
  const older = await accounts.signIn(ana, ofAna);
  assert.ok(older.ok);
  const link = await linkFor(accounts);
  const statements = ["useLink", "userByAddress", "addUser", "setPassword", "addSignIn", "removeSignIn"];
  const made: string[] = [];
  for (const last of statements) {
    const cut = new Error("Cut off.");
    const { finish } = await accounts.open(undefined, {
      between: (rows) => {
        const { addSignIn } = rows;
        const noting = {
          ...rows,
          addSignIn: (user: string, secret: string) => {
            made.push(secret);
            return addSignIn(user, secret);
          },
        };
        return watched(noting, (name) => {
          if (name === last) {
            throw cut;
          }
        });
      },
    });
    await assert.rejects(finish(link, ofEve, older.secret), cut, last);
    assert.equal(await accounts.userOf(eve), undefined, last);
    assert.ok(await accounts.whoAsks(older.secret), last);
  }
  assert.equal(made.length, 2);
  assert.deepEqual(await Promise.all(made.map(accounts.whoAsks)), [undefined, undefined]);
  assert.ok((await accounts.finish(link, ofEve)).ok);
});

test(`${engine}: (S) rules 8 and 10: of two at the same moment on two servers, one makes the user, 100 times`, async (t) => {
  const accounts = await people(t);
  const other = await accounts.open();
  for (let round = 0; round < 100; round += 1) {
    const address = `twice${round}@example.com`;
    const link = await linkFor(accounts, address);
    const outcomes = await Promise.all([accounts, other].map(({ finish }) => finish(link, ofEve)));
    assert.deepEqual(outcomes.map(({ ok }) => ok).toSorted(), [false, true]);
    assert.ok(outcomes.some((one) => one.ok || assert.deepEqual(one, failed)));
  }
  for (let round = 0; round < 100; round += 1) {
    const address = `two${round}@example.com`;
    const links = await Promise.all([accounts, other].map((one) => linkFor(one, address)));
    const outcomes = await Promise.all(links.map((link, index) => (index ? other : accounts).finish(link, ofEve)));
    const winners = outcomes.filter((one) => one.ok);
    assert.equal(winners.length, 1);
    assert.equal(winners[0]?.user, await accounts.userOf(address));
  }
});

test(`${engine}: (S) address, password and link stand in no error`, async (t) => {
  const accounts = await people(t);
  const link = await linkFor(accounts);
  const faults: Parameters<typeof accounts.open>[1][] = [
    {
      signUp: async ({ address, password }) => {
        throw new Error(`${address} ${password} ${link}`);
      },
    },
    {
      // Too long for its column, so the database refuses it, and says so with the value.
      signUp: async ({ store, address, password }) => {
        await store.setPassword(await store.makeUser(address), `${address} ${password} ${link}`.repeat(9));
        return undefined;
      },
    },
  ];
  for (const fault of faults) {
    const { finish } = await accounts.open(undefined, fault);
    await assert.rejects(finish(link, ofEve), (error) => {
      const all = inspect(error, { depth: 9, showHidden: true });
      assert.deepEqual(
        [eve, ofEve, link].filter((secret) => all.includes(secret)),
        [],
      );
      return true;
    });
  }
  assert.ok((await accounts.lookAt(link)).ok);
});
