import assert from "node:assert/strict";
import { test } from "node:test";
import { ctx, memoryStore } from "./support/memory-store.ts";
import { provider } from "./support/provider.ts";

// RFC 45 rule 6. The framework tests an address by it before the plugin gets one.
const pattern = /^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const taken = [
  ...[
    "ana@example.com",
    "Ana@Example.COM",
    "a@b.example",
    "ana.lee@example.com",
    "ana+tag@example.com",
    "_@example.com",
  ],
  ...[
    "o'neil@example.com",
    "-ana@example.com",
    "ana-@example.com",
    "+@example.com",
    "1@2.example",
    "ana@a.b.c.example",
  ],
  ...[
    "ana@xn--bcher-kva.example",
    "ana@a-.example",
    "ana_lee@long-name.example",
    "a.b.c.d@example.org",
    "'a@example.com",
  ],
  ...["ana@1-2.example", "A@B.EXAMPLE", "ana@example.invalid"],
];
const refused = [
  ...["", "ana", "@example.com", "ana@", "ana@example", "ana@@example.com", ".ana@example.com", "ana.@example.com"],
  ...[
    "ana..lee@example.com",
    "ana@example..com",
    "ana@-a.example",
    "ana@example.c",
    "ana@example.c0m",
    "ana'@example.com",
  ],
  ...["an a@example.com", "ana@example.com ", "ana@example.com\n", "aná@example.com", "ana@bücher.example"],
  ...["ana@[127.0.0.1]"],
];

test("RFC 45 rule 6: the pattern of the framework and the library agree on 40 addresses", async () => {
  assert.equal(taken.length + refused.length, 40);
  for (const address of [...taken, ...refused]) {
    // The library tests the address first, and then the password, which is too short. So no hash is computed.
    const { store, calls } = memoryStore();
    const code = await provider.signUp(ctx, { store, address, password: "short" }).catch((error) => error.body.code);
    const isTaken = taken.includes(address);
    assert.deepEqual(
      [pattern.test(address), code],
      [isTaken, isTaken ? "PASSWORD_TOO_SHORT" : "VALIDATION_ERROR"],
      address,
    );
    assert.deepEqual(calls, []);
  }
});
