import { allow, defineRole } from "@unpublished/contracts";

export const phone = defineRole("phone", {
  grants: [allow("customer.register")],
});
