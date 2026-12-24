// The programs in front of the app that may say who sent a request (RFC 47 rule 5).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp, plainAddress, readNetwork } from "@unpublished/kernel";
import { production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const variable = "APP__CORE__PROXIES";
const app = newFolder("app");
const load = (environment: Record<string, string> = {}, core: object = {}) =>
  loadApp(app, { ...production, ...environment }, { config: { app: "helpdesk", plugins: [], settings: { core } } });
const given = (...proxies: readonly unknown[]) => load({ [variable]: JSON.stringify(proxies) });
async function valueIn(loading: ReturnType<typeof load>) {
  const loaded = await loading;
  assert.ok(loaded.ok, JSON.stringify(loaded));
  return loaded.app.core.get("proxies");
}

test("RFC 47 rule 5: nobody is named unless the setting says so, and it comes from each place outside the app", async () => {
  assert.deepEqual(await valueIn(load()), []);
  const file = join(newFolder("computer"), "settings.json");
  writeFiles(join(file, ".."), { "settings.json": JSON.stringify({ core: { proxies: ["10.0.0.5"] } }) });
  assert.deepEqual(await valueIn(load({ APP_SETTINGS_FILE: file })), ["10.0.0.5"]);
});

test("RFC 47 rule 5: addresses and networks of both kinds, up to 50 of them", async () => {
  const all = ["127.0.0.1", "10.0.0.0/8", "192.0.2.7/32", "::1", "fd00::/8", "fc00::/7", "2001:db8::/128"];
  assert.deepEqual(await valueIn(given(...all)), all);
  const many = Array.from({ length: 50 }, (_, index) => `10.0.0.${index}`);
  assert.deepEqual(await valueIn(given(...many)), many);
  const loaded = await given(...many, "10.0.0.50");
  assert.deepEqual(loaded.ok ? [] : loaded.problems.map(({ code, fix }) => [code, fix]), [
    ["settings.invalid_value", 'write a list of at most 50 entries, written as JSON, such as ["a", "b"].'],
  ]);
});

test("(S) RFC 47 rule 5: anything else is refused, and so is a network with almost everybody in it", async () => {
  for (const wrong of [
    ...["proxy", "proxy.example.com", "10.0.0.5:80", "[::1]", "[::1]:80", "10.0.0.0/33", "::1/129", "10.0.0.0/"],
    ...["0.0.0.0/0", "10.0.0.0/7", "::/0", "fc00::/6", "10.0.0.0/08", "10.0.0.0/8/8", "10.0.0.0/-8", "10.0.0/8"],
    ...["", " 10.0.0.5", "10.0.0.5\n", "10.0.0.5,10.0.0.6", "fe80::1%eth0", "*", 10, null],
  ]) {
    const loaded = await given("127.0.0.1", wrong);
    assert.deepEqual(
      loaded.ok ? [] : loaded.problems.map(({ code, where }) => [code, ...where]),
      [["settings.invalid_value", `environment: ${variable}[1]`]],
      String(wrong),
    );
  }
});

test("(S) RFC 47 rule 5: a network of IPv6 that holds all of IPv4 is refused, however it is written", async () => {
  for (const wrong of [
    "::ffff:0:0/96",
    "::/7",
    "::/80",
    "::ffff:8000:0/95",
    "0:0:0:0:0:ffff:0:0/96",
    "::ffff:10.0.0.0/103",
  ]) {
    assert.equal((await given(wrong)).ok, false, wrong);
  }
  assert.equal((await given("::ffff:8000:0/97")).ok, false);
  assert.equal((await given("0:0:0:0:0:ffff:8000:0/97")).ok, false);
  assert.equal((await given("::ffff:10.0.0.0/104")).ok, true);
  assert.deepEqual(readNetwork("::ffff:10.0.0.0/104"), { address: "10.0.0.0", bits: 8, family: "ipv4" });
  assert.deepEqual(readNetwork("::ffff:a00:5"), { address: "10.0.0.5", bits: 32, family: "ipv4" });
});

test("RFC 47 rule 5: app.config.json cannot know what stands in front of the app", async () => {
  const loaded = await load({}, { proxies: ["127.0.0.1"] });
  assert.deepEqual(loaded.ok ? [] : loaded.problems, [
    {
      ...{ code: "settings.invalid_value", plugins: [] },
      message: '"proxies" of core comes only from outside the app, and never from app.config.json.',
      where: ['app.config.json: settings["core"]["proxies"]'],
      fix: `take it out, and write the list, such as ["127.0.0.1"], in the variable ${variable}.`,
    },
  ]);
});

test("RFC 47 rule 7: an address has one form, and a text that is none has no form", () => {
  assert.equal(plainAddress("2001:0DB8:0:0::7"), "2001:db8::7");
  assert.equal(plainAddress("::ffff:c633:6407"), "198.51.100.7");
  assert.equal(plainAddress("::198.51.100.7"), "::c633:6407"); // Another address: no `ffff`.
  for (const none of ["", "a", "127.1", "::1%lo", "[::1]", "1.2.3.4/32"]) {
    assert.equal(plainAddress(none), undefined, none);
  }
});
