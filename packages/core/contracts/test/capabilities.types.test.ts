import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppConfig, LoadedApp, PluginCode, PluginContext, PluginManifest, Promises } from "@unpublished/contracts";

export interface Notify {
  send: { input: { to: string; template: string; key: string }; output: { id: string } };
}
declare module "@unpublished/contracts" {
  interface Capabilities {
    "comm.notify": Notify;
  }
}

const provider: PluginCode = {
  key: "mail-a",
  provides: { "comm.notify": "1.2.0" },
  services: {
    "comm.notify": {
      async send(_ctx, mail) {
        return { id: mail.key };
      },
    },
  },
};
const manifest: PluginManifest = {
  format: 1,
  key: "mail-a",
  module: "./index.js",
  provides: { "comm.notify": "1.2.0" },
};
const config: AppConfig = { app: "helpdesk", plugins: ["mail-a", "survey"], providers: { "comm.notify": "mail-a" } };

const survey = (ctx: PluginContext) => ctx.use("comm.notify").send({ to: "a", template: "csat.invite", key: "k" });
const runSurvey = (app: LoadedApp): Promise<{ id: string }> => survey(app.contextOf("survey"));

test("the example of RFC 8 compiles against the package by its name", async () => {
  assert.deepEqual([manifest.key, config.app, typeof runSurvey], ["mail-a", "helpdesk", "function"]);
  const mail = { to: "a", template: "csat.invite", key: "k" };
  assert.deepEqual(await provider.services?.["comm.notify"]?.send({} as PluginContext, mail), { id: "k" });
});

const promises: Promises<"comm.notify"> = {
  "sends-once": async (service) => {
    const first = await service.send({ to: "a", template: "csat.invite", key: "k" });
    assert.equal(first.id, "k");
    // @ts-expect-error: it calls the service like a plugin, so it gives no context.
    await service.send({} as PluginContext, { to: "a", template: "csat.invite", key: "k" });
    // @ts-expect-error: a date is no plain data.
    await service.send({ to: new Date(), template: "csat.invite", key: "k" });
  },
  // @ts-expect-error: a promise takes its time.
  "says-so": () => true,
};

test("the example of RFC 12 compiles", () => {
  assert.deepEqual(Object.keys(promises), ["sends-once", "says-so"]);
});
