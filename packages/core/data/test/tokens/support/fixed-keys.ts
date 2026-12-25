// The keys of a server that never reads them, for a test that is not about them.
import type { TokenKeys } from "../../../src/tokens/tokens.ts";

export const fixedKeys = (key: Uint8Array): TokenKeys => ({
  ...{ counting: [key], forSignIn: key, isOld: false },
  ready: async () => {},
  forNewToken: async () => key,
});
