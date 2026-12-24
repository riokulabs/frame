import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { keyFrom, makeSecret, readSecret } from "../../src/tokens/tokens.ts";

const acme = "0197f0c2-0000-7000-8000-000000000001";
const right = Buffer.alloc(32, 1);

test("RFC 39 rule 2: the key is the 32 bytes that the database keeps as text", () => {
  const key = keyFrom("AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE");
  assert.deepEqual(Buffer.from(key), right);
  const { text, hash } = makeSecret(acme, key);
  assert.equal(readSecret(text, right)?.hash, hash);
});

test("RFC 39 rule 2: a server never goes on without a key, or with one that was changed", () => {
  assert.throws(() => keyFrom(undefined), /has no key for tokens yet.*migrate expand/);
  const whole = right.toString("base64url");
  const wrong = ["", whole.slice(1), `${whole}A`, `${whole}=`, `${whole.slice(0, -1)}F`, `${whole.slice(0, -1)}+`];
  for (const text of wrong) {
    assert.throws(
      () => keyFrom(text),
      (error) => {
        assert.match(String(error), /is damaged/);
        // (S) No error shows any part of it.
        assert.ok(!inspect(error).includes("AQEBAQEB"), text);
        return true;
      },
    );
  }
});
