import { id, route } from "@unpublished/sdk";

/** Who did what to an invoice, the newest first, 100 at most. The framework writes it with each change. */
export const history = route("GET /invoices/:invoice/history", {
  roles: ["accountant"],
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { entries } = await data.invoice.history(params.invoice);
    return entries.map(({ at, action, by, fields }) => ({ at, action, by, fields }));
  },
});
