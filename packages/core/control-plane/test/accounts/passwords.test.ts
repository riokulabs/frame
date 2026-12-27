// Which new passwords are too easy to guess (RFC 52 rules 15 to 17).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccounts } from "@unpublished/control-plane";
import { commonPasswords } from "../../src/accounts/common-passwords.ts";
import { tooEasy } from "../../src/accounts/passwords.ts";

const [isCommon, isRepeated, isName] = [
  "It is on the list of common passwords.",
  "It is one short text again and again.",
  "It is little more than your address or the name of the app.",
];
const reasonOf = (password: string, address = "ana@example.com", app = "Help") => {
  const refusal = tooEasy(password, address, app);
  return refusal && "message" in refusal ? refusal.message : refusal;
};
const refusedFor = (reason: string) => `This password is too easy to guess. Take another one. ${reason}`;

test("S-033.2: a password of the list is refused, with capital letters too", () => {
  for (const password of ["correcthorsebatterystaple", "Correct Horse Battery Staple", "1QAZ2wsx3edc4rfv"]) {
    assert.equal(reasonOf(password), refusedFor(isCommon), password);
  }
  assert.equal(reasonOf("correct horse battery stable"), undefined);
});

test("S-033.2: one text of at most 8 characters again and again is refused, and one of 9 is not", () => {
  const repeated = ["passwordpassword", "111111111111111", "x7Kq2mWzX7kQ2MwZ", "x7kq2mwzx7kq2mw", "😀bcdefgh😀bcdefg"];
  for (const password of repeated) {
    assert.equal(reasonOf(password), refusedFor(isRepeated), password);
  }
  for (const password of ["x7kq2mwzpx7kq2mwzp", "x7kq2mwzx7kq2ma"]) {
    assert.equal(reasonOf(password), undefined, password);
  }
});

test("S-033.2: the address or the name of the app with 7 characters beside it is refused, and with 8 it is not", () => {
  const address = "annabella@example.com";
  for (const password of ["annabella-7kq2mw", "x7k-ANNAbella-q2", "7kq2mw-Orchestra", "x7k-orCHestra-q2"]) {
    assert.equal(reasonOf(password, address, "Orchestra"), refusedFor(isName), password);
  }
  for (const password of ["annabella-7kq2mwz", "x7k-orchestra-q2m"]) {
    assert.equal(reasonOf(password, address, "Orchestra"), undefined, password);
  }
});

test("RFC 52 rule 15: a name counts from 4 characters on", () => {
  assert.equal(reasonOf("anna-7kq2mw", "anna@example.com"), refusedFor(isName));
  assert.equal(reasonOf("ana-7kq2mw", "ana@example.com", "abc"), undefined);
});

test("S-033.2: exactly 15 characters that are none of this are fine", () => {
  assert.equal(reasonOf("7kq2mwzx9pfvt4h"), undefined);
});

test("RFC 52 rule 16: each entry of the list can be met: 15 characters or more, small letters, and no address", () => {
  assert.deepEqual(
    [...commonPasswords].filter((entry) => !/^[a-z0-9 .]{15,}$/.test(entry) || entry !== entry.trim()),
    [],
  );
  assert.ok(commonPasswords.size > 500, `${commonPasswords.size}`);
});

test("S-033.2: the built package has the list, and a refusal reaches neither the provider nor the link", async () => {
  const unused = async () => assert.fail("Nothing but a look at the link is needed.");
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const accounts = makeAccounts({
    app: "Help",
    check: { signUp: unused, signIn: unused, hash: unused },
    tries: { countTries: unused, addTry: unused, removeTry: unused, removeEndedTries: unused },
    ...{ keys: { tries: key, known: key }, failuresPerNetwork: 100, signUpsPerNetwork: 5 },
    tables: {
      ...{ userByAddress: unused, addUser: unused, setPassword: unused, lockPassword: unused, putLink: unused },
      ...{
        useLink: unused,
        addSignIn: unused,
        findSignIn: unused,
        findSignIns: unused,
        removeSignIn: unused,
        removeSignInsOf: unused,
      },
      transaction: unused,
      findLink: async () => ({ kind: "sign-up", address: "eve@example.com" }),
    },
  });
  assert.deepEqual(await accounts.finish("link", "CorrectHorseBatteryStaple", { sender: "198.51.100.7" }), {
    ...{ ok: false, code: "input.invalid", message: refusedFor(isCommon), fields: ["password"] },
    faults: [{ field: "password", expected: "a password that is hard to guess" }],
  });
});
