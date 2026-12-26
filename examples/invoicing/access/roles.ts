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
    allow("invoice.update"),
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
