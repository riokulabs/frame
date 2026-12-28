import assert from "node:assert/strict";
import { test } from "node:test";
import { type MailText, openMail } from "../src/index.ts";
import { mailServer } from "./support/mail-server.ts";
import { accountFor, mailTo, newPassword } from "./support/sending.ts";

const to = "ana@example.com";
const link = "q7JmA-_".repeat(6).concat("x");
const page = "https://desk.example.com/welcome#";

const mails: Record<string, [MailText, page: string | undefined, subject: string, text: string]> = {
  "sign-up": [
    { mail: "sign-up", to, link },
    page,
    "Acme Helpdesk: confirm your address",
    `Somebody wants to sign up with ana@example.com. If it was you, open this within 7 days:

https://desk.example.com/welcome#${link}

If it was not you, do nothing.
`,
  ],
  "sign-up without a page": [
    { mail: "sign-up", to, link },
    undefined,
    "Acme Helpdesk: confirm your address",
    `Somebody wants to sign up with ana@example.com. If it was you, this is the code. It counts for 7 days:

${link}

If it was not you, do nothing.
`,
  ],
  "sign-up-taken": [
    { mail: "sign-up-taken", to },
    page,
    "Acme Helpdesk: you have an account already",
    `Somebody wanted to sign up with ana@example.com. This address has an account already, and nothing was changed.

If it was you, sign in. If you forgot your password, ask for a new one.

If it was not you, do nothing.
`,
  ],
  "new-password": [
    { mail: "new-password", to, link },
    page,
    "Acme Helpdesk: choose a new password",
    `Somebody asked for a new password for ana@example.com. If it was you, open this within an hour:

https://desk.example.com/welcome#${link}

If it was not you, do nothing. Your password stays as it is.
`,
  ],
  "new-password without a page": [
    { mail: "new-password", to, link },
    undefined,
    "Acme Helpdesk: choose a new password",
    `Somebody asked for a new password for ana@example.com. If it was you, this is the code. It counts for an hour:

${link}

If it was not you, do nothing. Your password stays as it is.
`,
  ],
  "password-changed": [
    { mail: "password-changed", to },
    page,
    "Acme Helpdesk: your password was changed",
    `The password for ana@example.com was changed, and every older sign-in has ended.

If it was not you, ask for a new password at once.
`,
  ],
  test: [
    { mail: "test", to },
    page,
    "Acme Helpdesk: a test",
    `This is a test for ana@example.com. The mail server takes the mails of this app.
`,
  ],
};

/** The lines of the head, each on one line, and the text, decoded. */
function read(mail: string) {
  const end = mail.indexOf("\r\n\r\n");
  const lines = mail
    .slice(0, end)
    .replace(/\r\n[ \t]/gu, " ")
    .split("\r\n");
  const head = new Map(lines.map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]));
  const body = Buffer.from(mail.slice(end + 4).replaceAll("=\r\n", ""), "latin1");
  const quoted = head.get("Content-Transfer-Encoding") === "quoted-printable";
  const text = quoted ? body.toString("latin1").replace(/=([\dA-F]{2})/gu, (_, hex) => fromHex(hex)) : body.toString();
  return { head, text: `${text.replaceAll("\r\n", "\n").trimEnd()}\n` };
}

const fromHex = (hex: string) => String.fromCharCode(Number.parseInt(hex, 16));

for (const [name, [mail, where, subject, text]] of Object.entries(mails)) {
  test(`S-033.2 sends and shows the mail ${name}`, async (t) => {
    const server = await mailServer(t);
    const options = { name: "Acme Helpdesk", ...(where && { page: where }) };
    const none = () => assert.fail("nothing is shown");
    const sending = openMail({ ...options, account: accountFor("127.0.0.1", server.port), show: none });
    assert.deepEqual(await sending.send(mail), { ok: true });
    const { head, text: arrived } = read(server.mails[0] ?? "");
    assert.equal(arrived, text);
    for (const varying of ["Date", "Message-ID", "Content-Transfer-Encoding"]) {
      assert.ok(head.delete(varying), varying);
    }
    assert.deepEqual(Object.fromEntries(head), {
      From: "Acme Helpdesk <desk@example.com>",
      To: to,
      Subject: subject,
      "Auto-Submitted": "auto-generated",
      "Content-Type": "text/plain; charset=utf-8",
      "MIME-Version": "1.0",
    });

    const shown: string[] = [];
    const showing = openMail({ ...options, account: "show", show: (words) => shown.push(words) });
    assert.deepEqual(await showing.send(mail), { ok: true });
    assert.deepEqual(shown, [`To: ${to}\nSubject: ${subject}\n\n${text}`]);
    assert.equal(server.connections.all, 1);
  });
}

test("S-033.2 writes a name with letters outside of ASCII", async (t) => {
  const server = await mailServer(t);
  await mailTo(t, accountFor("127.0.0.1", server.port), 5000, "Zoë & Łukasz").send(newPassword);
  const { head } = read(server.mails[0] ?? "");
  const words = (text = "") =>
    text.replace(/\?=\s+=\?/gu, "?==?").replace(/=\?utf-8\?([qb])\?(.*?)\?=/giu, (_, kind: string, coded: string) =>
      kind.toLowerCase() === "b"
        ? Buffer.from(coded, "base64").toString()
        : Buffer.from(
            coded.replaceAll("_", " ").replace(/=([\dA-F]{2})/gu, (_all, hex) => fromHex(hex)),
            "latin1",
          ).toString(),
    );
  assert.equal(words(head.get("From")), "Zoë & Łukasz <desk@example.com>");
  assert.equal(words(head.get("Subject")), "Zoë & Łukasz: choose a new password");
});

test("S-033.2 a name with a line break stays one line, and the mail has one receiver", async (t) => {
  const server = await mailServer(t);
  const name = "Acme\r\nBcc: eve@example.com\r\n\r\nHello <eve@example.com>, ";
  assert.deepEqual(await mailTo(t, accountFor("127.0.0.1", server.port), 5000, name).send(newPassword), { ok: true });
  const { head } = read(server.mails[0] ?? "");
  assert.equal(head.has("Bcc"), false);
  assert.equal(head.get("To"), newPassword.to);
  assert.match(head.get("From") ?? "", / <desk@example\.com>$/u);
  assert.equal(server.heard.plain.match(/^RCPT TO:.*$/gmu)?.length, 1);
  assert.match(server.heard.plain, new RegExp(`^RCPT TO:<${newPassword.to}>\r$`, "mu"));
});

for (const [name, offers, sender, receiver] of [
  ["that knows RFC 3461", ["AUTH PLAIN", "DSN"], " RET=HDRS", " NOTIFY=NEVER"],
  ["that does not", ["AUTH PLAIN"], "", ""],
] as const) {
  test(`S-033.2 says where a report goes and asks for none, with a server ${name}`, async (t) => {
    const server = await mailServer(t, { offers });
    await mailTo(t, accountFor("127.0.0.1", server.port)).send(newPassword);
    const said = server.heard.plain.match(/^(?:MAIL|RCPT) .*(?=\r$)/gmu);
    assert.deepEqual(said, [`MAIL FROM:<undelivered@example.com>${sender}`, `RCPT TO:<${newPassword.to}>${receiver}`]);
    assert.doesNotMatch(server.mails[0] ?? "", /undelivered/u);
  });
}

test("S-033.2 signs in only if the operator named a user", async (t) => {
  const server = await mailServer(t);
  assert.deepEqual(await mailTo(t, accountFor("127.0.0.1", server.port, false)).send(newPassword), { ok: true });
  assert.doesNotMatch(server.heard.plain, /^AUTH/mu);
});
