// What the code of a job gets, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type
// check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { id, integer, job } from "@unpublished/contracts";

test("the compiler knows the input of a job, and that it changes no record", () => {
  const receipt = job("invoice.sendReceipt", {
    input: { invoice: id("invoice", { required: true }), copies: integer() },
    tryFor: "2 hours",
    async run({ input, data, workspace, linkTo, job: { id: key, giveUp } }) {
      const found: [string, number | undefined] = [input.invoice, input.copies];
      // @ts-expect-error: it has no such field.
      input.customer;
      // @ts-expect-error: it may be absent.
      const copies: number = input.copies;
      // @ts-expect-error: it only reads.
      await data.invoice?.create({});
      giveUp([...found, copies, workspace, key, linkTo("/invoices")].join());
    },
  });
  assert.equal(receipt.name, "invoice.sendReceipt");
  job("invoice.countAll", {
    run({ input }) {
      // @ts-expect-error: it takes nothing.
      input.invoice;
    },
  });
  // @ts-expect-error: a time has a unit that the framework knows.
  job("invoice.sendReceipt", { tryFor: "2 weeks", run() {} });
});
