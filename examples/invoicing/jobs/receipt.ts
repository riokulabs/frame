import { id, job, on } from "@unpublished/sdk";
import { invoiceLetters } from "../services/letters.ts";

/**
 * After an error it is tried again, and `job.id` is the same each time, so nobody gets two. No person pays here, Stripe does. So
 * the job has a role of its own.
 */
export const sendReceipt = job("invoice.sendReceipt", {
  input: { invoice: id("invoice", { required: true }) },
  runsAs: "mailer",
  run: ({ input: { invoice }, use, job }) =>
    use(invoiceLetters).send({ key: job.id, invoice, opening: "Thank you for paying" }),
});

/** Saved with the payment, or not at all. The event has its name in `schema/invoice.json`. */
export const receipt = on("invoice.paid", ({ event, later }) => later(sendReceipt, { invoice: event.record }));
