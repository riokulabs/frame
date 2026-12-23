import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppConfig, LoadedApp, PluginCode, PluginContext, PluginManifest } from "@unpublished/contracts";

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
