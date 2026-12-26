// A job without `writes` that tries to change a record hears which word is missing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { namingWrites } from "../../src/run/only-reads.ts";

test("a method that changes something is not there, and the error names writes", () => {
  const count = async () => 3;
  const data = namingWrites("invoice.tell", { invoice: Object.freeze({ count }) }) as {
    readonly invoice: { readonly count: unknown; create(values: object): void };
  };
  assert.equal(data.invoice.count, count);
  assert.equal("create" in data.invoice, false);
  assert.throws(() => data.invoice.create({}), {
    name: "TypeError",
    message:
      'The job invoice.tell only reads, so data["invoice"] has no "create". To change records, add writes: ["invoice"] to the job.',
  });
});
