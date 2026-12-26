import { Money, service } from "@unpublished/sdk";
import { mailing } from "./mailing.ts";

/** A letter to the customer of an invoice. It reads with the rights of the job that sends it. */
export const invoiceLetters = service("invoiceLetters", ({ data, use }) => ({
  async send({ key, invoice, opening }: { readonly key: string; readonly invoice: string; readonly opening: string }) {
    const { project, total } = await data.invoice.get(invoice);
    const { name, customer } = await data.project.get(String(project));
    const { email } = await data.customer.get(String(customer));
    const text = `${opening} the invoice for ${name}: ${Money.from(total).format("en")}.`;
    await use(mailing).send({ key, to: email, text });
  },
}));
