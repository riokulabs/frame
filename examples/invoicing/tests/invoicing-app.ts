// The app as each test opens it: with a stand-in for the company that takes our payments, so that nobody needs its key.
import { join } from "node:path";
import { fake, type TestAppOptions, type TestWorkspace, testApp } from "@unpublished/testing";
import { paymentPages } from "../services/payment-pages.ts";

export const openInvoicing = ({ fakes = [] }: TestAppOptions = {}) =>
  testApp(join(import.meta.dirname, ".."), {
    fakes: [fake(paymentPages, { linkFor: (invoice) => `https://pay.example.com/${invoice}` }), ...fakes],
  });

/** A project in this company, and the accountant who made it. */
export async function harborIn(company: TestWorkspace) {
  const accountant = await company.member({ roles: ["accountant"] });
  const customer = await accountant.run("customer.create", { name: "Port Authority", email: "port@example.com" });
  const { id } = await accountant.run("project.create", { name: "Harbor", customer: customer.id });
  const project = String(id);
  const draft = async (amount = "120.00", currency = "EUR") => {
    const invoice = await accountant.run("invoice.create", { project, total: { amount, currency }, due: "2026-02-01" });
    return String(invoice.id);
  };
  const stateOf = async (invoice: string) => (await accountant.get("invoice", invoice)).status;
  return { accountant, project, draft, stateOf };
}

/** The status of a refusal, and its code. */
export const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];
