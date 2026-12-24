// The mark for the next page (RFC 27 rules 23 to 25).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type LastRecord, type MarkFor, type MarkKey, readMark, writeMark } from "../../src/find/mark.ts";

const appWide = async (mark: string, hex: string): Promise<MarkKey> => {
  const key = await crypto.subtle.importKey("raw", Buffer.from(hex, "hex"), "HKDF", false, ["deriveKey"]);
  return { mark, key };
};
// What HKDF gives for the purpose `page-mark` from `core.appKey` "0123456789abcdef0123456789abcdef".
const older = await appWide("bb4326ca", "dc75a0100f95765e94fa74f8c2b6fae7a7fc1bede88c914a0b3f0cfe7c2759cd");
const newer = await appWide("0a1b2c3d", "11".repeat(32));

const about: MarkFor = {
  workspaceId: "018f2f6e-0000-7000-8000-00000000000a",
  asker: { kind: "member", member: "anna" },
  question: { from: "ticket", where: { dueAt: { before: { now: true } } }, sort: ["-dueAt"] },
  order: "order-1",
};
const last: LastRecord = {
  values: ["2026-12-24T09:00:00.000Z", null],
  id: "018f2f6e-0000-7000-8000-000000000001",
};
/** Made with Python from the same `core.appKey`, for `about` and `last`, with the bytes 0 to 11 in front. */
const fromPython =
  "bb4326ca.AAECAwQFBgcICQoL5nXNJTmW3tXAu257D4h7nf7FPoGBtXOxok3RipJrtAM0dQUe0EvPCjYRy_TOFbq8GjVd313AiaN44NZcyV5jp5mB2X" +
  "G-IJjMx8IJtVrlY8o9kqP0KMKK8ikm";

const refused = async (mark: string, other: Partial<MarkFor> = {}, keys = [older]) => {
  await assert.rejects(readMark(keys, { ...about, ...other }, mark), {
    code: "data.page_mark_invalid",
    message: "This mark is not good for this question. Begin with the first page.",
    fields: [],
  });
};

test("RFC 27 rules 23 and 25: a mark that another program made from the same key is read", async () => {
  assert.deepEqual(await readMark([older], about, fromPython), last);
});

test("RFC 27 rule 23: a mark gives the place back, and shows nothing of it", async () => {
  const [one, two] = [await writeMark([older], about, last), await writeMark([older], about, last)];
  assert.deepEqual(await readMark([older], about, one), last);
  assert.match(one, /^bb4326ca\.[\w-]+$/);
  assert.notEqual(one, two);
  const bytes = Buffer.from(one.slice(9), "base64url").toString("latin1");
  for (const secret of ["2026", last.id, "ticket", "anna", about.workspaceId]) {
    assert.ok(!bytes.includes(secret) && !one.includes(secret), secret);
  }
});

test("RFC 27 rule 24: a mark with any character changed, left out or added is refused", async () => {
  for (let at = 0; at < fromPython.length; at++) {
    const [before, after] = [fromPython.slice(0, at), fromPython.slice(at + 1)];
    await refused(before + (fromPython[at] === "A" ? "B" : "A") + after);
    await refused(before + after);
  }
  // The last character has bits that say nothing. "=" and a space would be passed over.
  for (const changed of [`${fromPython.slice(0, -1)}n`, `${fromPython}=`, `${fromPython} `, `${fromPython}A`]) {
    await refused(changed);
  }
  for (const nothing of ["", ".", "bb4326ca", "bb4326ca.", "bb4326ca.AAAA", `BB4326CA${fromPython.slice(8)}`]) {
    await refused(nothing);
  }
});

test("RFC 27 rule 24: a mark of another person, agent, workspace, question or order is refused", async () => {
  const { question } = about;
  const others: Partial<MarkFor>[] = [
    { workspaceId: "018f2f6e-0000-7000-8000-00000000000b" },
    { asker: { kind: "member", member: "ben" } },
    { asker: { kind: "agent", agents: ["helper"], member: "anna" } },
    { asker: { kind: "token", token: "t1", member: "anna", scope: "read" } },
    { question: { ...question, from: "customer" } },
    { question: { ...question, sort: ["dueAt"] } },
    { question: { ...question, where: { dueAt: { before: "2026-12-24T09:00:00.000Z" } } } },
    { question: { ...question, strong: true } },
    { order: "order-2" },
  ];
  for (const other of others) {
    await refused(fromPython, other);
  }
  const ofAgent: MarkFor = { ...about, asker: { kind: "agent", agents: ["helper"], member: "anna" } };
  const mark = await writeMark([older], ofAgent, last);
  await refused(mark, { asker: { kind: "agent", agents: ["helper"], member: "ben" } });
  await refused(mark, { asker: { kind: "agent", agents: ["helper", "second"], member: "anna" } });
});

test("RFC 27 rule 23: how much of the list is asked for does not count, nor the order of the names", async () => {
  const { from, where, sort } = about.question as { [name: string]: string };
  const next = { sort, where, from, after: fromPython, limit: 50, count: "exact", offset: 0 } as MarkFor["question"];
  assert.deepEqual(await readMark([older], { ...about, question: next }, fromPython), last);
});

test("RFC 27 rule 25: while the key is being changed, both are read and the newer one writes", async () => {
  assert.deepEqual(await readMark([newer, older], about, fromPython), last);
  const mark = await writeMark([newer, older], about, last);
  assert.match(mark, /^0a1b2c3d\./);
  assert.deepEqual(await readMark([newer, older], about, mark), last);
  await refused(fromPython, {}, [newer]);
  await refused(fromPython.replace("bb4326ca", "0a1b2c3d"), {}, [newer, older]);
  await refused(fromPython, {}, []);
  await assert.rejects(writeMark([], about, last), { message: "A mark needs a key." });
});

test("RFC 27 rule 25: 10,000 marks never begin with the same 12 bytes", async () => {
  const marks = await Promise.all(Array.from({ length: 10_000 }, () => writeMark([older], about, last)));
  assert.equal(new Set(marks.map((mark) => mark.slice(9, 25))).size, 10_000);
});

test("RFC 27 rule 24: a mark that is too long is refused before anything decrypts it", async () => {
  const unused = { mark: "bb4326ca", key: "no key: using it would be another error" } as unknown as MarkKey;
  await refused(`bb4326ca.${"A".repeat(1_000_000)}`, {}, [unused]);
  await refused(`bb4326ca.${"A".repeat(65_528)}`, {}, [unused]);
  await assert.rejects(readMark([unused], about, `bb4326ca.${"A".repeat(65_527)}`), { name: "TypeError" });
});
