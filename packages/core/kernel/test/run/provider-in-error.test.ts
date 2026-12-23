// A plugin that cannot start because the service of another one lacks a method.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginContext } from "@unpublished/contracts";
import { startApp } from "@unpublished/kernel";
import { appOf, notStarted, withoutPlaces } from "../support/running-apps.ts";

const services = { "run.notify": { send: async (_: PluginContext, { text }: { text: string }) => ({ sent: text }) } };
const problemsOf = async (app: ReturnType<typeof appOf>) => withoutPlaces(await startApp(app).ended);
const correct = "correct what survey says, or disable it.";

test("a method that is missing names the plugin that has to provide it, beside the one that calls it", async () => {
  const survey = {
    start(ctx: PluginContext) {
      const service: object = ctx.use("run.notify");
      (service as { sned(): void }).sned();
    },
  };
  assert.deepEqual(await problemsOf(appOf({ mail: { services }, survey })), [
    notStarted(
      "survey says: service.sned is not a function",
      `${correct} If the function should come from another plugin, correct that one: mail (run.notify).`,
    ),
  ]);
});

test("another error names nobody else, and neither does a plugin that uses no other one", async () => {
  const fails = { start: () => assert.fail("no") };
  const [other] = await problemsOf(appOf({ mail: { services }, survey: fails }));
  assert.equal(other?.fix, correct);
  const wrong = { start: () => (({}) as { b(): void }).b() };
  const [alone] = await problemsOf(appOf({ survey: wrong }));
  assert.equal(alone?.fix, correct);
  const capabilities = [{ name: "run.notify", provider: "mail", version: "1.0.0" }];
  const needs = [{ capability: "run.notify", plugin: "desk", range: "^1.0" }];
  const [beside] = await problemsOf(
    appOf({ mail: { services }, survey: wrong }, { resolution: { capabilities, needs } }),
  );
  assert.equal(beside?.fix, correct);
  const [own] = await problemsOf(appOf({ mail: { services, ...wrong } }));
  assert.equal(own?.fix, "correct what mail says, or disable it.");
});
