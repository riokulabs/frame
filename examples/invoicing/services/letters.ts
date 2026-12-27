import { Money, service } from "@unpublished/sdk";
import { mailing } from "./mailing.ts";

/** A letter to the customer of an invoice. It reads with the rights of the job that sends it. */
export const invoiceLetters = service("invoiceLetters", ({ data, use }) => ({
  async send({ key, invoice, opening }: { readonly key: string; readonly invoice: string; readonly opening: string }) {
    const include = { project: { include: { customer: true } } } as const;
    const { project, total } = await data.invoice.get(invoice, { include });
    if ("unavailable" in project || "unavailable" in project.customer) {
      throw new Error("The role that sends this letter may not read the project or its customer.");
    }
    const text = `${opening} the invoice for ${project.name}: ${Money.from(total).format("en")}.`;
    await use(mailing).send({ key, to: project.customer.email, text });
  },
}));
