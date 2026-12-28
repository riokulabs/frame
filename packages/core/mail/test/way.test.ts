import assert from "node:assert/strict";
import { once } from "node:events";
import { type TestContext, test } from "node:test";
import tls from "node:tls";
import type { NotSent } from "../src/reasons.ts";
import { ofNobody, trusted } from "./support/certificates.ts";
import { type Behaviour, mailServer } from "./support/mail-server.ts";
import * as sending from "./support/sending.ts";

const { accountFor, mailTo, newPassword } = sending;
const right = trusted("right", "DNS:mail.example.com", "DNS:localhost", "IP:127.0.0.2", "IP:::1");
const otherName = trusted("other-name", "DNS:other.example.com");
const nobody = ofNobody("nobody", "DNS:mail.example.com");
const old: tls.TlsOptions = { minVersion: "TLSv1", maxVersion: "TLSv1.1", ciphers: "DEFAULT@SECLEVEL=0" };
const onlyGreeting = /^(?:EHLO [^\r\n]+\r\n(?:STARTTLS\r\n)?)?$/u;

const wrongWays: Record<string, [Behaviour, NotSent]> = {
  "no STARTTLS": [{ offers: ["AUTH PLAIN"] }, "not_encrypted"],
  "STARTTLS refused": [{ answers: { STARTTLS: "454 not now" } }, "not_encrypted"],
  "a server that is too old for STARTTLS": [{ answers: { EHLO: "502 what" } }, "not_encrypted"],
  "a certificate of nobody": [{ certificate: nobody }, "not_trusted"],
  "a certificate for another name": [{ certificate: otherName }, "not_trusted"],
  "TLS 1.1": [{ certificate: right, tls: old }, "not_encrypted"],
};

async function refusedWay(t: TestContext, behaviour: Behaviour, reason: NotSent): Promise<void> {
  sending.namesLeadHere(t);
  const server = await mailServer(t, behaviour);
  if (behaviour.direct) {
    sending.port465LeadsTo(t, server.port);
  }
  const port = behaviour.direct ? 465 : server.port;
  assert.deepEqual(await mailTo(t, accountFor("mail.example.com", port)).send(newPassword), { ok: false, reason });
  assert.equal(server.connections.all, 1);
  assert.match(server.heard.plain, onlyGreeting);
  assert.equal(server.heard.encrypted, "");
}

for (const always of [false, true]) {
  const how = always ? ", with NODE_TLS_REJECT_UNAUTHORIZED=0" : "";
  for (const [name, [behaviour, reason]] of Object.entries(wrongWays)) {
    test(`S-033.2 sends nothing over a wrong way: ${name}${how}`, async (t) => {
      if (always) {
        sending.withoutCertificateTest(t);
      }
      await refusedWay(t, behaviour, reason);
    });
    if (behaviour.certificate) {
      test(`S-033.2 sends nothing over a wrong way on 465: ${name}${how}`, async (t) => {
        if (always) {
          sending.withoutCertificateTest(t);
        }
        await refusedWay(t, { ...behaviour, direct: true }, reason);
      });
    }
  }
}

test("the variable of these tests does switch the test of a certificate off elsewhere", async (t) => {
  sending.withoutCertificateTest(t);
  const { port } = await mailServer(t, { certificate: nobody, direct: true });
  const socket = tls.connect({ host: "127.0.0.1", port });
  await once(socket, "secureConnect");
  socket.destroy();
});

test("S-033.2 sends over an encrypted way, with STARTTLS and on 465", async (t) => {
  sending.namesLeadHere(t);
  const later = await mailServer(t, { certificate: right });
  assert.deepEqual(await mailTo(t, accountFor("mail.example.com", later.port)).send(newPassword), { ok: true });
  assert.match(later.heard.plain, /^EHLO [^\r\n]+\r\nSTARTTLS\r\n$/u);
  assert.equal(later.mails.length, 1);

  const direct = await mailServer(t, { certificate: right, direct: true });
  sending.port465LeadsTo(t, direct.port);
  assert.deepEqual(await mailTo(t, accountFor("mail.example.com", 465)).send(newPassword), { ok: true });
  assert.equal(direct.heard.plain, "");
  assert.equal(direct.mails.length, 1);
});

test("S-033.2 sends unencrypted only to the three names of this computer", async (t) => {
  // A DNS server could name another computer for `localhost`, so none is asked.
  const asked: string[] = [];
  sending.namesLeadHere(t, (name) => asked.push(name));
  for (const host of ["localhost", "127.0.0.1", "::1"]) {
    const server = await mailServer(t, {
      offers: ["STARTTLS", "AUTH PLAIN"],
      host: host === "::1" ? host : "127.0.0.1",
    });
    assert.deepEqual(await mailTo(t, accountFor(host, server.port)).send(newPassword), { ok: true }, host);
    assert.equal(server.mails.length, 1, host);
    assert.equal(server.heard.encrypted, "", host);
  }
  assert.deepEqual(asked, []);
  for (const host of ["localhost.example.com", "127.0.0.2", "LOCALHOST.", "::ffff:127.0.0.1"]) {
    const server = await mailServer(t, { offers: ["AUTH PLAIN"], host: host === "127.0.0.2" ? host : "127.0.0.1" });
    const sent = await mailTo(t, accountFor(host, server.port)).send(newPassword);
    assert.deepEqual(sent, { ok: false, reason: "not_encrypted" }, host);
    assert.match(server.heard.plain, onlyGreeting, host);
  }
});

test("S-033.2 encrypts on 465 for this computer too", async (t) => {
  for (const host of ["localhost", "::1"]) {
    await t.test(host, async (inner) => {
      const server = await mailServer(inner, {
        certificate: right,
        direct: true,
        host: host === "::1" ? host : "127.0.0.1",
      });
      sending.port465LeadsTo(inner, server.port);
      assert.deepEqual(await mailTo(inner, accountFor(host, 465)).send(newPassword), { ok: true });
      assert.equal(server.mails.length, 1);
    });
  }
  await t.test("with a certificate of nobody", (inner) =>
    refusedWay(inner, { certificate: nobody, direct: true }, "not_trusted"),
  );
});

test("S-033.2 gives nothing for what the server says unencrypted after its 220", async (t) => {
  sending.namesLeadHere(t);
  const answers = { STARTTLS: "220 go on\r\n250-test\r\n250 DSN\r\n235 welcome\r\n250 yes" };
  const server = await mailServer(t, { certificate: right, answers });
  assert.deepEqual(await mailTo(t, accountFor("mail.example.com", server.port)).send(newPassword), { ok: true });
  assert.match(server.heard.encrypted, /^EHLO [^\r\n]+\r\nAUTH PLAIN /u);
  assert.doesNotMatch(server.heard.encrypted, /RET=|NOTIFY=/u);
  assert.equal(server.mails.length, 1);
});
