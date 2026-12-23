import assert from "node:assert/strict";
import { test } from "node:test";
import { answerHeaders, readKey, readVersion } from "../src/headers.ts";

const wrongVersion = { code: "request.invalid", message: 'If-Match: write one version in quotes, such as "7".' };
const wrongKey = {
  code: "request.invalid",
  message: 'Idempotency-Key: write a text of 1 to 190 characters of ASCII in quotes, such as "k1".',
};

test("RFC 37 rule 11: If-Match holds one version in quotes, and W/ in front changes nothing", () => {
  const good: [header: string | undefined, value: number | undefined][] = [
    ...([
      [undefined, undefined],
      ['"7"', 7],
      ['W/"7"', 7],
      ['"1"', 1],
    ] as [string | undefined, number | undefined][]),
    ['"9007199254740991"', Number.MAX_SAFE_INTEGER],
  ];
  for (const [header, value] of good) {
    assert.deepEqual(readVersion(header, { takesVersion: true }), { ok: true, value });
  }
  const wrong = [
    "",
    "*",
    "7",
    '"7',
    '7"',
    '""',
    '"0"',
    '"-1"',
    '"07"',
    '"1.5"',
    '"1e3"',
    '"+7"',
    '"7.0"',
    '"abc"',
    '" 7"',
    "'7'",
  ];
  wrong.push('"7", "8"', '"7","7"', 'w/"7"', 'W/ "7"', "W/7", '"7" ', '"9007199254740993"', '"\u0667"');
  for (const header of wrong) {
    assert.deepEqual(
      readVersion(header, { takesVersion: true }),
      {
        ...{ ok: false, failure: { ...wrongVersion, fields: ["If-Match"] } },
      },
      header,
    );
  }
});

test("RFC 37 rule 11: If-Match is refused by an action that takes no version, also with a good one", () => {
  assert.deepEqual(readVersion(undefined, { takesVersion: false }), { ok: true, value: undefined });
  for (const header of ['"7"', "*"]) {
    assert.deepEqual(readVersion(header, { takesVersion: false }), {
      ok: false,
      failure: {
        ...{ code: "request.invalid", message: "If-Match: this action takes no version. Leave the header out." },
        fields: ["If-Match"],
      },
    });
  }
});

test("RFC 37 rule 12: a repeat key is the same with quotes and without, and capitals count", () => {
  const good: [header: string | undefined, value: string | undefined][] = [
    [undefined, undefined],
    ['"k1"', "k1"],
    ["k1", "k1"],
    ["K1", "K1"],
    ['"a b"', "a b"],
    ['" "', " "],
    ['"a\\"b\\\\c"', 'a"b\\c'],
    ["it's!#[]~", "it's!#[]~"],
    ["k".repeat(190), "k".repeat(190)],
    [`"${"k".repeat(190)}"`, "k".repeat(190)],
    [`"${'\\"'.repeat(190)}"`, '"'.repeat(190)],
  ];
  for (const [header, value] of good) {
    assert.deepEqual(readKey(header), { ok: true, value });
  }
  const wrong = ["", '""', '"', '"k1', 'k1"', 'k"1', "a b", "a\\b", '"a\\b"', '"a"b"', '"a\\"', "é", '"é"', '"a\tb"'];
  wrong.push("k".repeat(191), `"${"k".repeat(191)}"`, '"k1", "k2"', '"a\u007f"', '"k1";a=1');
  for (const header of wrong) {
    assert.deepEqual(readKey(header), { ok: false, failure: { ...wrongKey, fields: ["Idempotency-Key"] } }, header);
  }
});

const id = "0197f0c2-0000-7000-8000-000000000005";

test("RFC 37 rule 14: a new record has its version and its address, with the workspace if the request had it", () => {
  for (const base of ["/api/v1", "/w/acme/api/v1"]) {
    const linkTo = (one: string) => `${base}/tickets/${one}`;
    assert.deepEqual(answerHeaders({ name: "ticket.create" }, { id, version: 1 }, linkTo), {
      ...{ ETag: '"1"', Location: `${base}/tickets/${id}` },
    });
  }
  // A collection of a plugin has the same headers. Its key stands in the address, which the caller makes.
  const inPlugin = answerHeaders({ name: "csat.answer.create" }, { id, version: 1 }, (one) => `/csat/answers/${one}`);
  assert.deepEqual(inPlugin, { ETag: '"1"', Location: `/csat/answers/${id}` });
});

test("RFC 37 rules 11 and 14: the ETag of an answer, sent as If-Match, gives the same version", () => {
  const { ETag = "" } = answerHeaders({ name: "ticket.close", target: "id" }, { id, version: 8 }, String);
  for (const header of [ETag, `W/${ETag}`]) {
    assert.deepEqual(readVersion(header, { takesVersion: true }), { ok: true, value: 8 });
  }
});

test("RFC 37 rule 14: without the ID of a new record, neither header is there, and no address is made", () => {
  const linkTo = () => assert.fail("an address was made");
  assert.deepEqual(answerHeaders({ name: "ticket.create" }, {}, linkTo), {});
  assert.deepEqual(answerHeaders({ name: "ticket.create" }, { version: 1 }, linkTo), {});
  // Any other action has the version alone, and only if it is about one record.
  assert.deepEqual(answerHeaders({ name: "ticket.close", target: "id" }, { id, version: 8 }, linkTo), { ETag: '"8"' });
  // Whoever changes a record has named its ID, so an output that leaves it out hides nothing.
  assert.deepEqual(answerHeaders({ name: "ticket.close", target: "id" }, { version: 8 }, linkTo), { ETag: '"8"' });
  assert.deepEqual(answerHeaders({ name: "ticket.delete", target: "id" }, { id }, linkTo), {});
  assert.deepEqual(answerHeaders({ name: "ticket.import" }, { id, version: 8 }, linkTo), {});
});
