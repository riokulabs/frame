import assert from "node:assert/strict";
import type { Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { NotSent } from "../src/reasons.ts";
import { type Behaviour, type MailServer, mailServer } from "./support/mail-server.ts";
import { accountFor, mailTo, marked, newPassword } from "./support/sending.ts";

const refusal = `550 no: ${marked.to} ${marked.link} ${marked.password}`;

const reasons: Record<string, [Behaviour, NotSent]> = {
  "a silent server": [{ answers: { greeting: null } }, "not_reached"],
  "a server that falls silent": [{ answers: { MAIL: null } }, "not_reached"],
  "one byte after the other": [{ instead: dripping }, "not_reached"],
  "a server that is full": [{ answers: { greeting: "421 later" } }, "not_reached"],
  "a server that breaks off in the middle": [{ answers: { RCPT: "break" } }, "not_reached"],
  "a server that breaks off before its yes": [{ answers: { mail: "break" } }, "not_reached"],
  "a refused password": [{ answers: { AUTH: refusal } }, "login_refused"],
  "a server without a login": [{ offers: [], answers: { AUTH: "502 what" } }, "login_refused"],
  "a refused sender": [{ answers: { MAIL: refusal } }, "refused"],
  "a refused receiver": [{ answers: { RCPT: refusal } }, "refused"],
  "a refused mail": [{ answers: { mail: refusal } }, "refused"],
};

// It also keeps its side open when the app has closed its own.
function dripping(socket: Socket): void {
  socket.write("220 ready\r\n");
  const timer = setInterval(() => socket.write("2"), 20);
  socket.once("close", () => clearInterval(timer));
}

async function closed({ connections }: MailServer): Promise<void> {
  for (let i = 0; connections.open > 0 && i < 100; i += 1) {
    await wait(5);
  }
  assert.equal(connections.open, 0);
}

for (const [name, [behaviour, reason]] of Object.entries(reasons)) {
  // The whole answer is compared, so nothing of the address, the link or the password is in it.
  test(`S-033.2 gives one reason and nothing more: ${name}`, { timeout: 5000 }, async (t) => {
    const server = await mailServer(t, behaviour);
    const sent = await mailTo(t, accountFor("127.0.0.1", server.port), 150).send(newPassword);
    assert.deepEqual(sent, { ok: false, reason });
    await closed(server);
    assert.equal(server.connections.all, 1, "it is tried once");
  });
}

async function closedPort(t: TestContext): Promise<number> {
  const { port } = await mailServer(t, { host: "127.0.0.3" });
  return port;
}

test("S-033.2 gives a reason where nobody listens, and where the password cannot be read", async (t) => {
  const nobody = await mailTo(t, accountFor("127.0.0.1", await closedPort(t))).send(newPassword);
  assert.deepEqual(nobody, { ok: false, reason: "not_reached" });

  const server = await mailServer(t);
  const password = {
    reveal: () => {
      throw new Error(marked.password);
    },
  };
  const account = { ...accountFor("127.0.0.1", server.port), login: { user: "desk", password } };
  assert.deepEqual(await mailTo(t, account).send(newPassword), { ok: false, reason: "not_reached" });
  assert.equal(server.connections.all, 0);
});

test("S-033.2 a refused receiver changes nothing for the next mail", async (t) => {
  const answers: Record<string, string> = { RCPT: refusal };
  const server = await mailServer(t, { answers });
  const mail = mailTo(t, accountFor("127.0.0.1", server.port));
  assert.deepEqual(await mail.send(newPassword), { ok: false, reason: "refused" });
  answers.RCPT = "250 yes";
  assert.deepEqual(await mail.send(newPassword), { ok: true });
  assert.equal(server.mails.length, 1);
});

// From the security notices of nodemailer: GHSA-ppgq-hq5v-jvjg, GHSA-88gx-fmgj-xx9h, GHSA-x4pp-6hmm-9gm8,
// GHSA-f2c2-38w6-2hm2 and GHSA-wwx8-gmvg-m95h, with domains that are nobody's. Each went to another domain than it
// seems to name.
const oddAddresses = [
  "<a@example.net(@example.org",
  "Victim <a@example.net (victim@example.org",
  "a@example.net<(@example.org",
  "a@example.net(@example.org",
  "<a@example.net> <@example.org",
  "Name <a@example.net> <b@example.org>",
  "victim@example.com\r\n.example.net",
  "victim@example.com \u0000.example.net",
  "victim@example.com\u0001.example.net",
  "victim@example.com\\@example.net",
  "victim@example\uff0f.com",
  'victim@example.com"".example.net',
  "victim@example.com<>.example.net",
  "ana@example.com, eve@example.com",
  "ana@example.com\n",
];

test("S-033.2 uses no address that can be read in two ways", async (t) => {
  const server = await mailServer(t);
  const mail = mailTo(t, accountFor("127.0.0.1", server.port));
  for (const to of oddAddresses) {
    assert.deepEqual(await mail.send({ ...newPassword, to }), { ok: false, reason: "refused" }, JSON.stringify(to));
  }
  const [odd] = oddAddresses as [string];
  for (const wrong of [{ from: odd }, { returnTo: odd }]) {
    const other = mailTo(t, { ...accountFor("127.0.0.1", server.port), ...wrong });
    assert.deepEqual(await other.send(newPassword), { ok: false, reason: "refused" });
  }
  assert.equal(server.connections.all, 0);
  assert.deepEqual(await mail.send({ ...newPassword, to: "o'neil_1.b+c-d@mail.example.com" }), { ok: true });
});
