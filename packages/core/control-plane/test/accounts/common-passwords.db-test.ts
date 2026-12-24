// A new password that is easy to guess is refused, and the link still counts, on a server (RFC 52 rules 15 and 17).
import assert from "node:assert/strict";
import { test } from "node:test";
import { hashOf } from "@unpublished/schema";
import type { Accounts } from "../../src/accounts/accounts.ts";
import { ana, engine, newSecret, people } from "./support/people.ts";

const annabella = "annabella@example.com";
const good = "7kq2mwzx9pfvt4h";
/** The app of these tests is called Orchestra. */
const easy = [
  ["Correct Horse Battery Staple", "It is on the list of common passwords."],
  ["Zq7-Zq7-Zq7-Zq7-", "It is one short text again and again."],
  ["Annabella-7kq2mw", "It is little more than your address or the name of the app."],
  ["7kq2mw-ORCHestra", "It is little more than your address or the name of the app."],
] as const;

async function linkFrom(asking: ReturnType<Accounts["askToSignUp"] | Accounts["askForNewPassword"]>): Promise<string> {
  const asked = await asking;
  assert.ok(asked.ok && asked.mail !== undefined && "link" in asked.mail, JSON.stringify(asked));
  return asked.mail.link;
}

test(`${engine}: (S) S-033.2: after each refusal the same link sets a good password, for signing up and for a new one`, async (t) => {
  const accounts = await people(t);
  const { askToSignUp, askForNewPassword, finish, lookAt, signIn, userOf } = accounts;
  for (const kind of ["sign-up", "new-password"] as const) {
    const link = await linkFrom(kind === "sign-up" ? askToSignUp(annabella) : askForNewPassword(annabella));
    const [calls, hashed] = [accounts.calls.length, accounts.hashed.length];
    for (const [password, reason] of easy) {
      // Compared whole, so the password stands nowhere in it.
      assert.deepEqual(await finish(link, password), {
        ...{ ok: false, code: "input.invalid", fields: ["password"] },
        message: `This password is too easy to guess. Take another one. ${reason}`,
        faults: [{ field: "password", expected: "a password that is hard to guess" }],
      });
    }
    assert.deepEqual([accounts.calls.length, accounts.hashed.length], [calls, hashed]);
    assert.deepEqual(await lookAt(link), { ok: true, for: kind, address: annabella });
    const password = `${good}-${kind}`;
    const done = await finish(link, password);
    assert.ok(done.ok);
    assert.equal(await userOf(annabella), done.user);
    assert.ok((await signIn(annabella, password)).ok);
  }
});

test(`${engine}: (S) RFC 52 rule 17: the length comes first, then the link, and only then what is easy to guess`, async (t) => {
  const { askToSignUp, finish } = await people(t);
  const used = await linkFrom(askToSignUp(annabella));
  assert.ok((await finish(used, good)).ok);
  for (const link of [newSecret(), used]) {
    const short = await finish(link, "11111111111111");
    assert.equal("message" in short && short.message, "This password cannot be used.");
    for (const [password] of easy) {
      assert.deepEqual(await finish(link, password), { ok: false, code: "auth.failed" });
    }
  }
});

test(`${engine}: S-033.2: whoever has a common password from before still signs in with it`, async (t) => {
  const { tables, anaId, signIn } = await people(t);
  await tables.setPassword(anaId, hashOf("correcthorsebatterystaple"));
  const signedIn = await signIn(ana, "correcthorsebatterystaple");
  assert.equal(signedIn.ok && signedIn.user, anaId);
});
