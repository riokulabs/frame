// The address that a route puts into a page or a mail. Somebody else may get it, so whoever asks must not choose where it leads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type LinkSettings, linksFor, type NamedBy } from "../../src/answer/links.ts";

const settings: LinkSettings = {
  ...{ workspaces: "many", workspaceHost: "*.example.com", publicUrl: "https://app.example.com", port: 3000 },
};
const common = "https://app.example.com/shown";

test("(S) a name that nobody has looked up leads to no other website, however the request gives it", () => {
  const wrong = [
    "evil.example.net#",
    "evil.example.net/",
    "evil.example.net?",
    "evil%2ecom/",
    "3405803777/",
    "3221226219#",
    "Acme",
  ];
  for (const name of wrong) {
    for (const by of [{ path: name }, { host: name }, { header: name }, { path: name, host: "acme" }] as NamedBy[]) {
      assert.equal(linksFor(by, settings).linkTo("/shown"), common, JSON.stringify(by));
    }
    assert.equal(linksFor({ path: name }, settings).before, "", name);
  }
  assert.equal(linksFor({ path: "acme", host: "birch" }, settings).linkTo("/shown"), common, "two that differ");
});

test("a link has the name that was found, or one that a workspace can have, and a path that names one stays", () => {
  assert.deepEqual(
    [
      linksFor({ path: "acme" }, settings).linkTo("/shown"),
      linksFor({ host: "acme" }, settings).linkTo("/shown"),
      linksFor({}, settings).linkTo("/shown", "birch"),
      linksFor({ path: "acme" }, settings).linkTo("/w/birch/shown"),
      linksFor({ host: "acme" }, settings).linkTo("/w/birch/shown"),
      linksFor({}, { ...settings, workspaces: "one" }).linkTo("/shown", "default"),
    ],
    [
      "https://app.example.com/w/acme/shown",
      "https://acme.example.com/shown",
      "https://app.example.com/w/birch/shown",
      "https://app.example.com/w/birch/shown",
      "https://app.example.com/w/birch/shown",
      common,
    ],
  );
});
