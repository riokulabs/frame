import { definePlugin } from "@unpublished/contracts";

// biome-ignore lint/style/noDefaultExport: this is how a plugin is given to the framework.
export default definePlugin({
  key: "welcome",
  requires: { "text.greeting": "^1.0" },
  async start(ctx) {
    const guest = ctx.settings.get<string>("guest");
    const { text } = await ctx.use("text.greeting").greet({ name: guest });
    console.log(text);
  },
  stop(ctx) {
    console.log(ctx.settings.get<string>("farewell"));
  },
});
