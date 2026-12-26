// The app as each test opens it: with a stand-in for the company that takes our payments, so that nobody needs its key.
import { join } from "node:path";
import { fake, type TestAppOptions, type TestWorkspace, testApp } from "@unpublished/testing";
import { mailing } from "../services/mailing.ts";
import { paymentPages } from "../services/payment-pages.ts";

export const openInvoicing = ({ fakes = [] }: TestAppOptions = {}) =>
  testApp(join(import.meta.dirname, ".."), {
    fakes: [fake(paymentPages, { linkFor: (invoice) => `https://pay.example.com/${invoice}` }), ...fakes],
  });

/** In place of the company that sends our mail. */
export function mailbox() {
  const sent: { readonly to: string; readonly text: string }[] = [];
  const keys = new Set<string>();
  const box = { isDown: false, losesAnswer: false };
  return {
    fake: fake(mailing, {
      async send({ key, to, text }) {
        if (box.isDown) {
          throw new Error("Nobody answers.");
        }
        // The real one does the same: with a key that it knows, it sends nothing.
        if (!keys.has(key)) {
          keys.add(key);
          sent.push({ to, text });
        }
        if (box.losesAnswer) {
          throw new Error("The connection was cut.");
        }
      },
    }),
    box,
    /** What was sent since the last call. */
    opened: () => sent.splice(0),
  };
}

/** What Stripe says when somebody has paid. */
export const tellPaid = (company: TestWorkspace, id: string, invoice: string) =>
  company.stranger.post("/webhooks/stripe", {
    body: { id, type: "invoice.paid", data: { object: { metadata: { invoice } } } },
    signed: true,
  });

/** A project in this company, and the accountant who made it. */
export async function harborIn(company: TestWorkspace, email = "port@example.com") {
  const accountant = await company.member({ roles: ["accountant"], name: "Ana" });
  const customer = await accountant.run("customer.create", { name: "Port Authority", email });
  const { id } = await accountant.run("project.create", { name: "Harbor", customer: customer.id });
  const project = String(id);
  const draft = async (amount = "120.00", currency = "EUR", due = "2026-02-01") => {
    const invoice = await accountant.run("invoice.create", { project, total: { amount, currency }, due });
    return String(invoice.id);
  };
  /** An invoice that the customer has. */
  const sent = async (amount?: string, due?: string) => {
    const invoice = await draft(amount, "EUR", due);
    await accountant.post(`/invoices/${invoice}/send`);
    return invoice;
  };
  const stateOf = async (invoice: string) => (await accountant.get("invoice", invoice)).status;
  return { accountant, project, draft, sent, stateOf };
}

/** The status of a refusal, and its code. */
export const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];
