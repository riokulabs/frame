import { allow, defineRole } from "@unpublished/sdk";

export const phone = defineRole("phone", {
  grants: [allow("customer.register")],
});
