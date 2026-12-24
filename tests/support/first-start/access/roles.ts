import { allow, defineRole } from "@unpublished/sdk";

export const agent = defineRole("agent", {
  grants: [allow("customer.read"), allow("customer.create"), allow("ticket.read"), allow("ticket.create")],
});
