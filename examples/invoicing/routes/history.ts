import { id, oneOf, route } from "@unpublished/sdk";

/**
 * Who did what to an invoice, the newest first, 100 at most. The framework writes it with each change, and names a member by ID.
 * The names come from the members themselves. For somebody whom the caller may not see, there is none.
 */
export const history = route("GET /invoices/:invoice/history", {
  roles: ["accountant"],
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { entries } = await data.invoice.history(params.invoice);
    const ids = entries.flatMap(({ by }) => (by && "member" in by ? [by.member] : []));
    const members = await data["core.member"].find({ where: { id: oneOf([...new Set(ids)]) }, limit: 100 });
    const names = new Map(members.records.map(({ id, name }) => [id, name]));
    return entries.map(({ at, action, by, fields }) => ({
      at,
      action,
      by: by && "member" in by ? { ...by, name: names.get(by.member) ?? null } : by,
      fields,
    }));
  },
});
