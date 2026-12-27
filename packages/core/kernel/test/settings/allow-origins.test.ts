// The pages of other websites that may use the app (RFC 31 rules 20 and 21).
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadApp } from "@unpublished/kernel";
import { development, production } from "../support/environments.ts";
import { newFolder } from "../support/plugin-folders.ts";

const variable = "APP__CORE__ALLOW_ORIGINS";
const folder = newFolder("app");
const load = (mode: Readonly<Record<string, string>>, given?: unknown, core: object = {}) =>
  loadApp(
    folder,
    { ...mode, ...(given !== undefined && { [variable]: JSON.stringify(given) }) },
    { config: { app: "helpdesk", plugins: [], settings: { core } } },
  );
const codes = async (loading: ReturnType<typeof load>) => {
  const loaded = await loading;
  return loaded.ok ? [] : loaded.problems.map(({ code }) => code);
};

test("(S) a website may use the app only if its whole address is named outside of the app, and never by a pattern", async () => {
  const shop = "https://shop.example.com";
  const loaded = await load(production, [shop, "https://10.0.0.5:8443"]);
  assert.deepEqual(loaded.ok && loaded.app.core.get("allowOrigins"), [shop, "https://10.0.0.5:8443"]);
  for (const wrong of [
    ...["*", "https://*", "https://*.example.com", "https://shop.*", "null", "shop.example.com", "https://"],
    ...[`${shop}/`, `${shop}/page`, `${shop}?a`, `${shop}#a`, "https://a@shop.example.com", "https://Shop.example.com"],
    ...["http://shop.example.com", "http://localhost.example.com", "http://localhost:5173", ` ${shop}`, `${shop}\n`],
    ...[`${shop},https://b.example.com`, "file://", "", 1, null],
  ]) {
    assert.deepEqual(await codes(load(production, [shop, wrong])), ["settings.invalid_value"], String(wrong));
  }
  assert.deepEqual(await codes(load(development, ["http://localhost:5173"])), []);
  assert.deepEqual(await codes(load(development, ["http://shop.example.com"])), ["settings.invalid_value"]);
  assert.deepEqual(await codes(load(production, undefined, { allowOrigins: [shop] })), ["settings.invalid_value"]);
});
