// The settings for requests: how large a body may be, and how a workspace is named (RFC 36 rules 10 and 14).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp } from "@unpublished/kernel";
import { production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const app = newFolder("app");
const load = (core: object, environment: Record<string, string> = {}) =>
  loadApp(app, { ...production, ...environment }, { config: { app: "helpdesk", plugins: [], settings: { core } } });

/** A setting given in each of the three places, and how a problem names the place. */
function placesOf(name: string, variable: string, value: string | number | boolean) {
  const file = join(newFolder("computer"), "settings.json");
  writeFiles(join(file, ".."), { "settings.json": JSON.stringify({ core: { [name]: value } }) });
  return [
    { outcome: load({ [name]: value }), where: `app.config.json: settings["core"]["${name}"]` },
    { outcome: load({}, { APP_SETTINGS_FILE: file }), where: `${file}: ["core"]["${name}"]` },
    { outcome: load({}, { [variable]: `${value}` }), where: `environment: ${variable}` },
  ];
}

async function accepts(name: string, variable: string, value: string | number | boolean) {
  for (const { outcome, where } of placesOf(name, variable, value)) {
    const loaded = await outcome;
    assert.ok(loaded.ok, `${where}: ${JSON.stringify(loaded)}`);
    assert.equal(loaded.app.core.get(name), value, where);
  }
}

async function refuses(name: string, variable: string, value: string | number, fix: string) {
  for (const { outcome, where } of placesOf(name, variable, value)) {
    const loaded = await outcome;
    assert.deepEqual(loaded.ok ? [] : loaded.problems, [
      {
        ...{ code: "settings.invalid_value", plugins: [], message: `"${name}" of core does not fit.` },
        ...{ where: [where], fix },
      },
    ]);
  }
}

test("RFC 36 rules 10 and 14: what holds when nothing is set", async () => {
  const loaded = await load({});
  assert.ok(loaded.ok);
  const { core } = loaded.app;
  assert.deepEqual(
    [core.get("bodyLimit"), core.get("workspaceHost"), core.get("workspaceHeader")],
    [1_048_576, undefined, false],
  );
});

test("RFC 36 rule 10: a body may be allowed to have up to 16 MB, and not one byte more", async () => {
  const [name, variable] = ["bodyLimit", "APP__CORE__BODY_LIMIT"];
  await accepts(name, variable, 1);
  await accepts(name, variable, 16_777_216);
  for (const wrong of [0, -1, 16_777_217, 1.5, "1MB"]) {
    await refuses(name, variable, wrong, "write a whole number from 1 to 16777216.");
  }
});

test("RFC 36 rule 14: the host of a workspace is a star for its name, and then a host", async () => {
  const [name, variable] = ["workspaceHost", "APP__CORE__WORKSPACE_HOST"];
  const label = "a".repeat(63);
  for (const host of [
    "*.example.com",
    "*.help-desk.example.co.uk",
    "*.xn--bcher-kva.example",
    "*.localhost",
    `*.${label}`,
  ]) {
    await accepts(name, variable, host);
  }
  const wrong = [
    ...["*", "*.", "a.*.com", "**.com", "*.*.com", "*.example.com:8080", "example.com", "*example.com"],
    ...["https://*.example.com", "*.example.com/", "*.example.com.", "*..com", "*.-a.com", "*.a-.com", "*.a_b.com"],
    ...["*.Example.com", "*.bücher.example", " *.example.com", "*.example.com ", "*.example.com\n", `*.${label}a`],
    `*.${Array.from({ length: 4 }, () => label).join(".")}`,
  ];
  const fix =
    'write "*." and the name of a host, such as "*.example.com": small letters, digits and hyphens, and no port.';
  for (const host of wrong) {
    await refuses(name, variable, host, fix);
  }
});

test("RFC 36 rule 14: the header is only looked at when the setting says so", async () => {
  await accepts("workspaceHeader", "APP__CORE__WORKSPACE_HEADER", true);
  for (const wrong of ["yes", "TRUE", "1"]) {
    await refuses("workspaceHeader", "APP__CORE__WORKSPACE_HEADER", wrong, "write true or false.");
  }
});

test("RFC 36 rules 10 and 14: an empty variable is refused, and does not count as absent", async () => {
  for (const variable of ["APP__CORE__BODY_LIMIT", "APP__CORE__WORKSPACE_HOST", "APP__CORE__WORKSPACE_HEADER"]) {
    const loaded = await load({}, { [variable]: "" });
    const problems = loaded.ok ? [] : loaded.problems.map(({ code, where }) => [code, ...where]);
    assert.deepEqual(problems, [["settings.invalid_value", `environment: ${variable}`]]);
  }
});

test("RFC 45 rule 4: nobody can sign up unless the setting says so", async () => {
  await accepts("signUp", "APP__CORE__SIGN_UP", true);
  const absent = await load({});
  assert.equal(absent.ok && absent.app.core.get("signUp"), false);
  for (const wrong of ["yes", "TRUE", "1"]) {
    await refuses("signUp", "APP__CORE__SIGN_UP", wrong, "write true or false.");
  }
});

test("RFC 52 rule 2: how many failures and how many sign-ups one sender may have is a whole number from 1 to 100,000", async () => {
  for (const [name, variable] of [
    ["failuresPerNetwork", "APP__CORE__FAILURES_PER_NETWORK"],
    ["signUpsPerNetwork", "APP__CORE__SIGN_UPS_PER_NETWORK"],
  ] as const) {
    await accepts(name, variable, 1);
    await accepts(name, variable, 100_000);
    for (const wrong of [0, 100_001, 1.5]) {
      await refuses(name, variable, wrong, "write a whole number from 1 to 100000.");
    }
  }
});
