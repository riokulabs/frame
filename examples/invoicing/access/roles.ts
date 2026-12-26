import { allow, defineRole } from "@unpublished/sdk";

/** Does the invoices, and sees everything. */
export const accountant = defineRole("accountant", {
  grants: [
    allow("customer.read"),
    allow("customer.create"),
    allow("customer.update"),
    allow("project.read"),
    allow("project.create"),
    allow("project.update"),
    allow("time.read"),
    allow("invoice.read"),
    allow("invoice.create"),
    // The customer has the others already, so their amount stays.
    allow("invoice.update", { where: ({ record }) => record.status.eq("draft") }),
    allow("invoice.bill"),
    allow("invoice.deliver"),
  ],
});

/** Works on projects, and writes down for how long. Sees no times of a colleague, and no invoices. */
export const worker = defineRole("worker", {
  grants: [
    allow("customer.read", { fields: ["name"] }),
    allow("project.read"),
    allow("time.create"),
    allow("time.read", { where: ({ record, principal }) => record.createdBy.eq(principal.member) }),
    allow("time.update", { where: ({ record, principal }) => record.createdBy.eq(principal.member) }),
    allow("time.delete", { where: ({ record, principal }) => record.createdBy.eq(principal.member) }),
  ],
});

/** No person has these two. A route names them in `runsAs`, and has their rights while it runs. */
export const billing = defineRole("billing", {
  grants: [allow("invoice.read", { fields: ["status"] }), allow("invoice.send")],
});
export const payments = defineRole("payments", {
  grants: [allow("invoice.read", { fields: ["status"] }), allow("invoice.pay"), allow("invoice.receivePayment")],
});
