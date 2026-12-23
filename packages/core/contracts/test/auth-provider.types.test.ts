// The types of a plugin that signs people in (RFC 45 rule 32). The compiler is the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type AuthProvider, definePlugin, type PluginContext } from "@unpublished/contracts";

const provider: AuthProvider = {
  async signUp(_ctx, { store, address, password }) {
    const user = await store.makeUser(address);
    await store.setPassword(user, `hash of ${password}`);
    await store.makeSignIn(user, "a secret");
    return "a secret";
  },
  async signIn(_ctx, { store, address }) {
    const found = await store.userByAddress(address);
    return found?.passwordHash;
  },
  hash: async (_ctx, { password }) => `hash of ${password}`,
};

test("RFC 45 rule 32: a plugin gives all three functions, and no other plugin can name them", () => {
  const code = definePlugin({ key: "auth", provides: { "core.auth": "1.0.0" }, services: { "core.auth": provider } });
  assert.equal(code.services?.["core.auth"], provider);
  // @ts-expect-error `signIn` is missing.
  definePlugin({ key: "auth", services: { "core.auth": { signUp: provider.signUp } } });
  const { hash: _, ...without } = provider;
  // @ts-expect-error `hash` is missing (RFC 51 rule 19).
  definePlugin({ key: "auth", services: { "core.auth": without } });
  // @ts-expect-error A hash is made without the store, and without the address.
  const looks: AuthProvider["hash"] = async (_ctx, { store }) => typeof store;
  assert.equal(typeof looks, "function");
  // @ts-expect-error It is no capability that a plugin can use.
  const use = (ctx: PluginContext) => ctx.use("core.auth");
  assert.equal(typeof use, "function");
});
