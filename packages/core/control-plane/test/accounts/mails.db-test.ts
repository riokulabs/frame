// Nobody's mailbox is filled, and nobody signs up a hundred times (S-033.2, RFC 52 rules 2 to 4 and 12 to 14).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountMail, From, Outcome } from "../../src/accounts/accounts.ts";
import { ana, ben, type Desk, engine, ofAna, people, watched } from "./support/people.ts";
import { passing } from "./support/time.ts";

const [eve, tom] = ["eve@example.com", "tom@example.com"];
const [failed, limited, silent] = [
  { ok: false, code: "auth.failed" },
  { ok: false, code: "limit.exceeded" },
  { ok: true },
];
type Asked = Outcome<{ readonly mail?: AccountMail }>;
type Asking = Pick<Desk, "askToSignUp" | "askForNewPassword">;
const from = (sender: string): From => ({ sender });

function linkIn(outcome: Asked): string {
  assert.ok(outcome.ok && outcome.mail !== undefined && "link" in outcome.mail, JSON.stringify(outcome));
  return outcome.mail.link;
}
/** A server where the time of the tries can pass. */
async function deskWithTime(t: Parameters<typeof people>[0], more: { readonly signUpsPerNetwork?: number } = {}) {
  const { open } = await people(t);
  const { lengths, between, pass } = passing();
  return { desk: await open(undefined, { ...more, triesBetween: between }), lengths, pass };
}

for (const [kind, address, other, ask] of [
  ["sign-up", eve, tom, (desk: Asking, to: string) => desk.askToSignUp(to)],
  ["new-password", ana, ben, (desk: Asking, to: string) => desk.askForNewPassword(to)],
] as const) {
  test(`${engine}: (S) rules 13 and 14: ${kind}: five mails in an hour, the sixth is not sent, and the fifth link works`, async (t) => {
    const { desk, lengths, pass } = await deskWithTime(t);
    const links: string[] = [];
    for (let time = 0; time < 5; time += 1) {
      links.push(linkIn(await ask(desk, time % 2 === 0 ? address : address.toUpperCase())));
    }
    assert.equal(new Set(links).size, 5);
    assert.deepEqual(await ask(desk, address), silent);
    const [fifth = ""] = links.slice(-1);
    assert.deepEqual(await desk.lookAt(fifth), { ok: true, for: kind, address });
    linkIn(await ask(desk, other));
    assert.deepEqual([...lengths].toSorted(), kind === "sign-up" ? [3600] : [3600, 900]);

    await pass();
    const next = linkIn(await ask(desk, address));
    assert.deepEqual(await desk.lookAt(fifth), failed);
    assert.ok((await desk.finish(next, "a password for the test")).ok);
  });
}

test(`${engine}: (S) rule 13: an address with a user is told once in an hour, and keeps its five for a new password`, async (t) => {
  const { desk, pass } = await deskWithTime(t);
  const told = { ok: true, mail: { mail: "sign-up-taken", to: ana } };
  assert.deepEqual(await desk.askToSignUp(ana), told);
  for (let time = 0; time < 5; time += 1) {
    assert.deepEqual(await desk.askToSignUp(ana), silent);
  }
  for (let time = 0; time < 5; time += 1) {
    linkIn(await desk.askForNewPassword(ana));
  }
  await pass();
  assert.deepEqual(await desk.askToSignUp(ana), told);
});

test(`${engine}: (S) rules 13 and 14: the same statements with and without a user, at the limit too`, async (t) => {
  const { open } = await people(t);
  const seen: string[] = [];
  const desk = await open(undefined, {
    between: (rows) => watched(rows, (name) => seen.push(name)),
    triesBetween: (tries) => ({
      ...tries,
      countTries: (about) => {
        seen.push("count");
        return tries.countTries(about);
      },
      addTry: (about, seconds) => {
        seen.push("add");
        return tries.addTry(about, seconds);
      },
    }),
  });
  const [through, reached, link] = [["count", "add", "count"], ["count"], ["userByAddress", "putLink"]];
  const signUps = [
    [...through, ...through, ...through, ...link],
    ...Array.from({ length: 4 }, () => [...through, ...through, ...reached, ...link]),
    [...through, ...reached],
  ];
  const newPasswords = [
    ...Array.from({ length: 5 }, () => [...through, ...through, ...link]),
    [...through, ...reached],
  ];
  for (const [ask, expected] of [
    [desk.askToSignUp, signUps],
    [desk.askForNewPassword, newPasswords],
  ] as const) {
    for (const address of [ana, eve]) {
      for (const [time, statements] of expected.entries()) {
        seen.length = 0;
        assert.ok((await ask(address)).ok);
        assert.deepEqual(seen, statements, `${address} ${time}`);
      }
    }
  }
});

test(`${engine}: (S) rules 4 and 12: the sixth sign-up of one sender is refused, whatever the address, and again after an hour`, async (t) => {
  const { desk, pass } = await deskWithTime(t, { signUpsPerNetwork: 5 });
  const wrong = await desk.askToSignUp("no address", from("2001:db8:0:7::1"));
  assert.equal(!wrong.ok && wrong.code, "input.invalid");
  for (let time = 0; time < 5; time += 1) {
    linkIn(await desk.askToSignUp(`somebody${time}@example.com`, from(`2001:db8:0:7::${time}`)));
  }
  const last = from("2001:db8:0:7:ffff::1");
  for (const address of [eve, ana, "somebody0@example.com"]) {
    assert.deepEqual(await desk.askToSignUp(address, last), limited);
  }
  // It comes before the limit.
  assert.deepEqual(await desk.askToSignUp("no address", last), wrong);
  linkIn(await desk.askToSignUp(eve, from("2001:db8:0:8::1")));
  await pass();
  linkIn(await desk.askToSignUp(tom, last));
});

test(`${engine}: (S) rule 12: a sign-up counts for the sender also when the address is at its limit`, async (t) => {
  const { open } = await people(t);
  const desk = await open(undefined, { signUpsPerNetwork: 5 });
  for (let time = 0; time < 5; time += 1) {
    linkIn(await desk.askToSignUp(eve, from(`203.0.113.${time}`)));
  }
  for (let time = 0; time < 5; time += 1) {
    assert.deepEqual(await desk.askToSignUp(eve), silent);
  }
  assert.deepEqual(await desk.askToSignUp(tom), limited);
});

test(`${engine}: (S) rule 14: a new password counts for the sender, together with failures`, async (t) => {
  const { open } = await people(t);
  const desk = await open(undefined, { failuresPerNetwork: 3 });
  const wrong = await desk.askForNewPassword("no address");
  assert.equal(!wrong.ok && wrong.code, "input.invalid");
  assert.deepEqual(await desk.signIn(ben, "wrong"), failed);
  linkIn(await desk.askForNewPassword(ana));
  assert.deepEqual(await desk.askForNewPassword(eve), silent);
  for (const address of [ana, eve]) {
    assert.deepEqual(await desk.askForNewPassword(address), limited);
  }
  assert.deepEqual(await desk.signIn(ana, ofAna), limited);
  linkIn(await desk.askForNewPassword(ana, from("203.0.113.1")));
});

test(`${engine}: (S) rule 3: of twenty requests at once for one address on two servers, at most five give a mail`, async (t) => {
  const { open } = await people(t);
  const servers = [await open(undefined, { max: 10 }), await open(undefined, { max: 10 })];
  for (const ask of [
    (desk: Asking, sender: From) => desk.askToSignUp(eve, sender),
    (desk: Asking, sender: From) => desk.askForNewPassword(ana, sender),
  ]) {
    const asked = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        servers.map((desk, which) => ask(desk, from(`203.0.113.${index * 2 + which}`))),
      ).flat(),
    );
    assert.ok(asked.every(({ ok }) => ok));
    const mails = asked.filter((one) => one.ok && one.mail !== undefined).length;
    assert.ok(mails <= 5, `${mails}`);
  }
});
