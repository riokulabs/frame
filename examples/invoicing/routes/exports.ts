import { around, reply, route } from "@unpublished/sdk";

/** For everything below this address: who gets in, and how often. */
export const rule = around("/exports/*", { roles: ["accountant"], limit: "10 per hour" });

/** A file for the program of the accountant. */
export const invoices = route("GET /exports/invoices.csv", {
  async handle({ data }) {
    const lines = ["invoice,due,status,amount,currency"];
    let after: string | undefined;
    do {
      const page = await data.invoice.find({ sort: ["due"], limit: 200, ...(after !== undefined && { after }) });
      for (const { id, due, status, total } of page.records) {
        const { amount, currency } = total as { amount: string; currency: string };
        lines.push([id, due, status, amount, currency].join(","));
      }
      after = page.next;
    } while (after !== undefined);
    return reply(`${lines.join("\n")}\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="invoices.csv"',
      },
    });
  },
});
