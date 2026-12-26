import { route, signed, stripe, unchecked } from "@unpublished/sdk";

/** What we need of the message that Stripe sends. */
interface PaymentEvent {
  id: string;
  type: string;
  data: { object: { metadata: { invoice: string } } };
}

/** Stripe has no account here, so its signature says that the message is real. */
export const paid = route("POST /webhooks/stripe", {
  from: signed(stripe, { secret: "env:STRIPE_SECRET" }),
  body: unchecked<PaymentEvent>(),
  ignore: ({ body }) => body.type !== "invoice.paid",
  once: ({ body }) => body.id, // They send a message again if they hear nothing.
  runsAs: "payments",
  action: "invoice.receivePayment",
  writes: ["invoice"],
  calls: ["invoice.pay"],
  async handle({ body, data }) {
    const { invoice } = body.data.object.metadata;
    // Until this is saved, nobody else changes the invoice. For an ID in the address, the framework does that by itself.
    await data.invoice.get(invoice, { select: ["status"], lock: true });
    await data.invoice.pay(invoice);
  },
});
