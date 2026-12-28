import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { Sent } from "../src/reasons.ts";
import { mailServer } from "./support/mail-server.ts";
import { accountFor, mailTo, newPassword } from "./support/sending.ts";

const stopped: Sent = { ok: false, reason: "stopped" };
const soon = 100;
// A mail that nobody gives up would otherwise be waited for.
const limit = { timeout: 5000 };

async function until(happened: () => boolean): Promise<void> {
  for (let i = 0; !happened() && i < 400; i += 1) {
    await wait(5);
  }
  assert.ok(happened(), "it never happened");
}

test("S-033.2 sends ten at once, lets a thousand wait, and refuses one more", limit, async (t) => {
  const server = await mailServer(t, { answers: { greeting: null } });
  const mail = mailTo(t, accountFor("127.0.0.1", server.port));
  const sent = Array.from({ length: 1010 }, () => mail.send(newPassword));
  assert.deepEqual(await mail.send(newPassword), { ok: false, reason: "too_many" });
  await until(() => server.connections.all === 10);
  await wait(soon);
  assert.equal(server.connections.all, 10);

  await mail.close(AbortSignal.abort());
  assert.deepEqual(await Promise.all(sent), Array(1010).fill(stopped));
  await until(() => server.connections.open === 0);
  assert.equal(server.connections.all, 10);
});

test("S-033.2 the time of a mail begins with its turn, and a failed one gives its place away", limit, async (t) => {
  const patience = 300;
  const answers: Record<string, string | null> = { greeting: null };
  const server = await mailServer(t, { answers });
  const mail = mailTo(t, accountFor("127.0.0.1", server.port), patience);
  const ten = Array.from({ length: 10 }, () => mail.send(newPassword));
  const start = performance.now();
  const eleventh = mail.send(newPassword).then((sent) => ({ sent, after: performance.now() - start }));
  await until(() => server.connections.all === 10);
  answers.greeting = "220 ready";
  assert.deepEqual(await Promise.all(ten), Array(10).fill({ ok: false, reason: "not_reached" }));
  const { sent, after } = await eleventh;
  assert.deepEqual(sent, { ok: true });
  assert.ok(after >= patience - 5, `it waited for its turn, and was there after ${after} ms`);
});

test("S-033.2 waits at the end for what is on its way and what waits, and takes no more", limit, async (t) => {
  const server = await mailServer(t);
  const mail = mailTo(t, accountFor("127.0.0.1", server.port));
  const sent = Array.from({ length: 11 }, () => mail.send(newPassword));
  await mail.close(new AbortController().signal);
  assert.deepEqual(await Promise.all(sent), Array(11).fill({ ok: true }));
  assert.equal(server.mails.length, 11);
  assert.deepEqual(await mail.send(newPassword), stopped);
});

test("S-033.2 gives up at the end what is not done in time, and leaves no connection", limit, async (t) => {
  const server = await mailServer(t, { answers: { MAIL: null } });
  const mail = mailTo(t, accountFor("127.0.0.1", server.port));
  const sent = Array.from({ length: 11 }, () => mail.send(newPassword));
  await until(() => server.connections.all === 10);
  await mail.close(AbortSignal.timeout(soon));
  assert.deepEqual(await Promise.all(sent), Array(11).fill(stopped));
  await until(() => server.connections.open === 0);
  assert.equal(server.connections.all, 10);
});
