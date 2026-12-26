// What the code of a job gets, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type
// check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type Data, Decimal, decimal, id, integer, job } from "@unpublished/contracts";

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
  const price = job("invoice.tell", {
    input: { price: decimal({ precision: 9, scale: 2, required: true }) },
    run() {},
  });
  const enqueue = ({ later }: Pick<ActionContext, "later">) => {
    later(receipt, { invoice: "1" });
    later(receipt, { invoice: "1", copies: 2 }, { after: "2 hours" });
    later(price, { price: Decimal.from("1").plus("2") });
    // @ts-expect-error: a field is missing.
    later(receipt, { copies: 2 });
    // @ts-expect-error: a number is no ID.
    later(receipt, { invoice: 1 });
    // @ts-expect-error: it has no such field.
    later(receipt, { invoice: "1", customer: "2" });
    // @ts-expect-error: seconds need their word.
    later(receipt, { invoice: "1" }, { after: 60 });
    // @ts-expect-error: the job itself, and not its name.
    later("invoice.sendReceipt", { invoice: "1" });
  };
  assert.equal(typeof enqueue, "function");
  // @ts-expect-error: a time has a unit that the framework knows.
  job("invoice.sendReceipt", { tryFor: "2 weeks", run() {} });
});

test("with writes, a job changes records like a route, and starts other jobs like every job", () => {
  const changing = job("invoice.remind", {
    input: { invoice: id("invoice", { required: true }) },
    writes: ["invoice.reminders"],
    calls: ["invoice.close"],
    async run({ input, data, run, emit, newId, later }) {
      const changes: Data = data;
      await run("invoice.close", { id: newId(), changes });
      emit("invoice.reminded", input.invoice);
      later(changing, { invoice: input.invoice }, { after: "1 day" });
      // @ts-expect-error: the job has no such input.
      later(changing, { invoce: input.invoice });
    },
  });
  assert.equal(changing.name, "invoice.remind");
  job("invoice.count", {
    // @ts-expect-error: only for a job with writes.
    calls: ["invoice.close"],
    run({ run }) {
      const none: undefined = run;
      return none;
    },
  });
});
