// What the code that follows an event gets, as the compiler sees it. When a line below `@ts-expect-error` begins to compile,
// the type check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { id, job, on } from "@unpublished/contracts";

test("the compiler knows that what follows an event only starts jobs, and waits for nothing", () => {
  const receipt = job("invoice.sendReceipt", { input: { invoice: id("invoice", { required: true }) }, run() {} });
  const one = on("invoice.paid", ({ event, later }) => later(receipt, { invoice: event.record }));
  assert.deepEqual([one.kind, one.events], ["on", "invoice.paid"]);
  const several = on(["invoice.created", "invoice.updated"], ({ event: { changed, version }, later }) => {
    if (changed.includes("total") && version > 1) {
      later(receipt, { invoice: "1" }, { after: "2 hours" });
    }
    // @ts-expect-error: an ID is a text.
    later(receipt, { invoice: version });
  });
  assert.deepEqual(several.events, ["invoice.created", "invoice.updated"]);
  // @ts-expect-error: it has no records.
  on("invoice.paid", ({ data }) => data);
  // @ts-expect-error: it has no value of a field.
  on("invoice.paid", ({ event }) => event.total);
  // @ts-expect-error: nobody would wait for it.
  on("invoice.paid", async ({ event, later }) => later(receipt, { invoice: event.record }));
});
