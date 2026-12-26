import { date, extend, id, reply, route } from "@unpublished/sdk";
import { billLater } from "../jobs/bill-later.ts";
import { remind } from "../jobs/remind.ts";
import { paymentPages } from "../services/payment-pages.ts";
import { pricing } from "../services/pricing.ts";

/** Writes a draft for all the work on a project. Called twice, it bills the same work twice: a time does not know its invoice. */
export const bill = route("POST /projects/:project/invoices", {
  params: { project: id("project") },
  body: { due: date({ required: true }) },
  action: "invoice.bill",
  writes: ["invoice"],
  async handle({ params: { project }, body: { due }, data, use }) {
    const total = await use(pricing).totalFor(project);
    const { id } = await data.invoice.create({ project, total, due });
    return reply({ id, total }, { status: 201 });
  },
});

/** The same in a week, with the work that is there by then. It changes nothing now, so `writes` is empty. */
export const billNextWeek = route("POST /projects/:project/invoices/next-week", {
  params: { project: id("project") },
  body: { due: date({ required: true }) },
  action: "invoice.planBill",
  writes: [],
  async handle({ params: { project }, body: { due }, later }) {
    later(billLater, { project, due }, { after: "7 days" });
  },
});

/**
 * From a draft to an open invoice, once. No role of a person may take this step itself: `billing` does it here, for whoever
 * may do `invoice.deliver`.
 */
export const send = route("POST /invoices/:invoice/send", {
  params: { invoice: id("invoice") },
  action: "invoice.deliver",
  writes: ["invoice"],
  calls: ["invoice.send"],
  runsAs: "billing",
  async handle({ params, data, later }) {
    await data.invoice.send(params.invoice);
    // Saved with the change, or not at all.
    later(remind, { invoice: params.invoice }, { after: "30 days" });
  },
});

/** The address is there for each collection. An open invoice also says where to pay it. */
export const withPaymentPage = extend("GET /api/v1/invoices/:id", {
  after: ({ params, answer, use }) =>
    answer?.["status"] === "open" ? { ...answer, payAt: use(paymentPages).linkFor(params.id) } : undefined,
});
