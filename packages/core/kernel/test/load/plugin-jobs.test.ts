// The jobs of a plugin: its manifest and its code have to name the same ones.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineJob, type PluginCode, type PluginManifest } from "@unpublished/contracts";
import { checkKeys } from "../../src/load/check-keys.ts";
import { comparePlugin } from "../../src/load/compare-plugin.ts";
import { contributionsOf } from "../../src/load/contributions.ts";
import { lostDefinitions } from "../../src/load/lost-definitions.ts";

const module = "./index.js";
const check = (jobs: unknown) => checkKeys([{ name: "mail", manifest: { key: "mail", module, jobs } }]);
const job = (name: string) => defineJob(name, { summary: "Sends it", input: {}, run: async () => {} });

const refused = (place: string, message: string) => ({
  code: "plugin.invalid_manifest",
  plugins: ["mail"],
  message: `The manifest of mail ${message}`,
  where: [`mail: ${place}`],
  fix: 'tell the author of mail: "jobs" is a list with the name of each job, none twice.',
});

test("the manifest has a list of names, none twice", () => {
  assert.deepEqual([check(undefined), check([]), check(["mail.note.send"])], [[], [], []]);
  assert.deepEqual(check("mail.note.send"), [refused("jobs", 'has the jobs "mail.note.send", which are no list.')]);
  assert.deepEqual(check(["a.b", 5, "a.b"]), [
    refused("jobs[1]", "has the job 5, which is no name."),
    refused("jobs[2]", "names the job a.b more than once."),
  ]);
});

test("the manifest and the code have the same jobs, in any order", () => {
  const compare = (code: unknown, manifest: unknown) =>
    comparePlugin(
      {
        ...{ name: "mail", code: { key: "mail", contributes: code } },
        ...{ brought: contributionsOf("mail", { contributes: code }) },
        manifest: { format: 1, key: "mail", module, jobs: manifest },
      },
      () => false,
    ).map(({ code: of, message, where, fix }) => [of, message, ...where, fix]);
  const [send, sort] = [job("mail.note.send"), job("mail.note.sort")];
  assert.deepEqual(compare([send, sort], ["mail.note.sort", "mail.note.send"]), []);
  assert.deepEqual(compare(undefined, undefined), []);
  const place = (name: string) => `mail: jobs["${name}"]`;
  assert.deepEqual(compare([send], ["mail.note.sort"]), [
    [
      ...[
        "plugin.manifest_mismatch",
        "The code of mail has the job mail.note.send, and its manifest does not name it.",
      ],
      place("mail.note.send"),
      'if the plugin is yours, add "mail.note.send" to "jobs" in plugin.manifest.json, or take it out of its code. Otherwise tell its author.',
    ],
    [
      ...[
        "plugin.manifest_mismatch",
        "The manifest of mail names the job mail.note.sort, and its code does not have it.",
      ],
      place("mail.note.sort"),
      'if the plugin is yours, take "mail.note.sort" out of "jobs" in plugin.manifest.json, or add the job to its code. Otherwise tell its author.',
    ],
  ]);
});

test("a job that a plugin defines and does not hand over is named", async () => {
  const lost = lostDefinitions(() => false);
  const plugin = { name: "mail", manifest: { format: 1, key: "mail", module } as PluginManifest };
  await lost.watch(plugin, async () => {
    job("mail.note.sort");
    return { value: { key: "mail", contributes: [job("mail.note.send")] } as PluginCode };
  });
  assert.deepEqual(
    lost.problems().map(({ message }) => message),
    ['The code of mail defines the job "mail.note.sort", and does not hand it over. It would have no effect.'],
  );
});
