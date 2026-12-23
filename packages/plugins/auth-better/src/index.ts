// The plugin `auth-better`: passwords with Better Auth (RFC 45 rules 32 to 37).
import { definePlugin } from "@unpublished/sdk";
import { provider } from "./provider.ts";

export default definePlugin({
  key: "auth-better",
  provides: { "core.auth": "1.0.0" },
  services: { "core.auth": provider },
});
