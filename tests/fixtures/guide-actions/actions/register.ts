import { defineAction, string } from "@unpublished/contracts";

export const register = defineAction("customer.register", {
  summary: "Add a customer who called",
  input: { name: string({ required: true, max: 120 }), email: string({ required: true, max: 200 }) },
  output: {},
  writes: ["customer"],
  risk: "low",
  async run(ctx, input) {
    await ctx.data("customer").create({ name: input.name, email: input.email.toLowerCase() });
    return {};
  },
});
