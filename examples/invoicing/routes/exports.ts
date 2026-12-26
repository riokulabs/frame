import { around, reply, route } from "@unpublished/sdk";

/** For everything below this address: who gets in, and how often. */
export const rule = around("/exports/*", { roles: ["accountant"], limit: "10 per hour" });

/** A file for the program of the accountant. */
export const invoices = route("GET /exports/invoices.csv", {
  async handle({ data }) {
    const lines = ["invoice,due,status,amount,currency"];
    let isMore = true;
    // 200 is the most for one page. After 10,000 invoices the framework refuses, so a file is never cut without a word.
    for (let offset = 0; isMore; offset += 200) {
      const page = await data.invoice.find({ sort: ["due"], limit: 200, offset });
      for (const { id, due, status, total } of page.records) {
        const { amount, currency } = total as { amount: string; currency: string };
        lines.push([id, due, status, amount, currency].join(","));
      }
      isMore = page.more;
    }
    return reply(`${lines.join("\n")}\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="invoices.csv"',
      },
    });
  },
});
