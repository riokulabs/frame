import { createHmac } from "node:crypto";
import { singleton } from "@unpublished/sdk";

/** The client of the company that takes our payments. In your app, it comes from their package. */
class PaymentPages {
  readonly #key: string;

  constructor(key: string) {
    this.#key = key;
  }

  /** Signed, so that nobody can make a page for an invoice that is not ours. */
  linkFor(invoice: string): string {
    const signature = createHmac("sha256", this.#key).update(invoice).digest("hex");
    return `https://pay.example.com/${invoice}?signature=${signature}`;
  }
}

/** Made once, at the first use. If the variable is missing, the app does not start, and names it. */
export const paymentPages = singleton("paymentPages", {
  secrets: { key: "env:PAYMENT_KEY" },
  create: ({ key }) => new PaymentPages(key.reveal()),
});
