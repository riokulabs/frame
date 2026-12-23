import { definePlugin } from "@unpublished/contracts";

// biome-ignore lint/style/noDefaultExport: this is how a plugin is given to the framework.
export default definePlugin({
  key: "hello-short",
  provides: { "text.greeting": "1.0.0" },
  services: {
    "text.greeting": {
      async greet(_ctx, { name }) {
        return { text: `Hi ${name}!` };
      },
    },
  },
});
