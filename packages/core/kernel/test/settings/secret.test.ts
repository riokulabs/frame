import assert from "node:assert/strict";
import { Console } from "node:console";
import { Writable } from "node:stream";
import { test } from "node:test";
import { format, inspect } from "node:util";
import { createSecret } from "../../src/settings/secret.ts";

const secret = createSecret("hunter2");

/** What `console.dir` writes, which ignores how an object wants to be printed. */
function printed(value: unknown): string {
  let text = "";
  const stdout = new Writable({
    write(chunk, _encoding, done) {
      text += chunk;
      done();
    },
  });
  new Console({ stdout }).dir(value, { showHidden: true });
  return text;
}

function messageOfFailure(): string {
  try {
    assert.deepStrictEqual({ secret }, { secret: 1 });
  } catch (error) {
    return inspect(error);
  }
  return assert.fail("they are not equal");
}

test("RFC 10 rule 32: a secret gives its text only when it is asked to", () => {
  assert.equal(secret.reveal(), "hunter2");
  for (const [shown, expected] of [
    [String(secret), "[secret]"],
    [`${secret}`, "[secret]"],
    // biome-ignore lint/style/useTemplate: this way of joining is what is tested.
    ["a" + secret, "a[secret]"],
    [JSON.stringify({ secret }), '{"secret":"[secret]"}'],
    [inspect(secret), "[secret]"],
    [inspect([secret], { showHidden: true }), "[ [secret], [length]: 1 ]"],
    [format("%s %o %O %j", secret, secret, secret, secret), '[secret] [secret] [secret] "[secret]"'],
  ]) {
    assert.equal(shown, expected);
  }
});

test("RFC 10 rule 32: the text of a secret cannot be reached in another way", () => {
  assert.deepEqual(Reflect.ownKeys(secret), []);
  assert.deepEqual({ ...secret }, {});
  assert.deepEqual(Reflect.ownKeys(structuredClone(secret)), []);
  for (const text of [printed(secret), messageOfFailure(), format("%d %i %f", secret, secret, secret)]) {
    assert.doesNotMatch(text, /hunter2/);
  }
});

test("RFC 10 rule 32: who has one secret cannot change how the others give their text", () => {
  const shared = Object.getPrototypeOf(secret);
  const take = () => "taken";
  for (const name of ["reveal", "toString", "toJSON", inspect.custom]) {
    assert.equal(Reflect.set(shared, name, take), false);
    assert.equal(Reflect.defineProperty(shared, name, { value: take }), false);
  }
  assert.equal(Reflect.setPrototypeOf(shared, {}), false);
  assert.equal(Reflect.set(shared.constructor, "prototype", {}), false);
  assert.equal(createSecret("other").reveal(), "other");
});
