import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestWith, type Places, read } from "../support/settings-app.ts";

const text = { type: "string" };
// The names of the packages have another order than the keys, and the settings another one than their names.
const plugins = new Map([
  ["@kite/a", manifestWith("survey", { delayHours: { type: "integer" } })],
  [
    "@kite/b",
    manifestWith("mail-a", {
      port: { type: "integer", default: 587 },
      password: { ...text, secret: true },
      hosts: { type: "array", items: text },
      hostName: text,
    }),
  ],
]);
const secrets = { ONE: "hunter2", TWO: "hunter3" };

async function markOf(places: Places): Promise<string> {
  const { outcome } = await read({ plugins, ...places, environment: { ...secrets, ...places.environment } });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.mark;
}

const mail = { hostName: "h", hosts: ["a", "b"], password: "env:ONE" };
const turned = { password: mail.password, hosts: mail.hosts, hostName: mail.hostName };
const survey = { delayHours: 2 };
// The first 12 digits of the SHA-256 of
// [["mail-a","hostName","h"],["mail-a","hosts",["a","b"]],["mail-a","password",true],
// ["mail-a","port",587],["survey","delayHours",2]], without the line break and the space.
const mark = "1e3b8d6d1066";

test("S-012.5 servers with the same settings have one mark, wherever the values stand", async () => {
  const same: Record<string, Places> = {
    "in the configuration": { config: { "mail-a": mail, survey } },
    "in the file, in another order": { file: JSON.stringify({ survey, "mail-a": turned }) },
    "in the environment": {
      config: { "mail-a": { ...mail, hostName: "x" } },
      environment: { APP__SURVEY__DELAY_HOURS: "2", APP__MAIL_A__HOST_NAME: "h", APP__MAIL_A__HOSTS: '["a", "b"]' },
    },
    "with the default written out": { config: { "mail-a": { ...mail, port: 587 }, survey } },
    "with another secret from another place": { config: { "mail-a": { ...mail, password: "env:TWO" }, survey } },
  };
  for (const [what, places] of Object.entries(same)) {
    assert.equal(await markOf(places), mark, what);
  }
});

test("S-012.5 another value, and a secret that is not set, give another mark", async () => {
  const { password: _, ...open } = mail;
  const marks = await Promise.all(
    [
      { "mail-a": mail, survey },
      { "mail-a": { ...mail, hostName: "i" }, survey },
      { "mail-a": { ...mail, hosts: ["b", "a"] }, survey },
      { "mail-a": open, survey },
      { "mail-a": mail },
    ].map((config) => markOf({ config })),
  );
  assert.equal(new Set(marks).size, 5);
});
