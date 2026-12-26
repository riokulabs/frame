import { id, job } from "@unpublished/sdk";
import { mailing } from "../services/mailing.ts";

/**
 * Asks for the money once more, if nobody has paid. It reads with the rights that whoever sent the invoice has by then. After an
 * error it is tried again, so the letter has a key: with the same one, nobody gets it twice.
 */
export const remind = job("invoice.remind", {
  input: { invoice: id("invoice", { required: true }) },
  async run({ input, data, use, job }) {
    const { status, project, total } = await data.invoice.get(input.invoice);
    if (status !== "open") {
      return;
    }
    const { name, customer } = await data.project.get(String(project));
    const { email } = await data.customer.get(String(customer));
    const text = `The invoice for ${name} is still open: ${total?.amount} ${total?.currency}.`;
    await use(mailing).send({ key: job.id, to: String(email), text });
  },
});
