import { allow, defineRole, except } from "@unpublished/contracts";

export const agent = defineRole("agent", {
  grants: [
    allow("customer.read"),
    allow("ticket.read"),
    allow("ticket.create"),
    allow("ticket.update"),
    allow("ticket.close"),
    allow("ticket.reopen"),
    allow("ticket.delete"),
  ],
});

export const customer = defineRole("customer", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
      fields: except("priority"),
    }),
    allow("ticket.reopen", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
