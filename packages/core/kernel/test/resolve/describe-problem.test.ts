import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppPlugins, ManifestRead, ResolveProblem } from "@unpublished/contracts";
import { resolve } from "@unpublished/kernel";

type Names = Record<string, unknown>;
const offers = (version: unknown) => ({ provides: { "comm.notify": version } });
const needs = (range: unknown) => ({ requires: { "comm.notify": range } });
const chosen = (plugin: string) => ({ "comm.notify": plugin });

const provider = (plugin: string, version: string, ...misfits: string[]) => ({ plugin, version, misfits });
const need = (plugin: string, range: string) => ({ plugin, range });

interface Example {
  plugins: Record<string, { provides?: Names; requires?: Names }>;
  providers?: AppPlugins["providers"];
  problem: ResolveProblem;
}

/** Everything that a problem of comm.notify has when nothing else is said. */
const base = { capability: "comm.notify", providers: [], needs: [], invalid: [], solvedBy: [] };
const theChoice = ['app: providers["comm.notify"]'];

const examples: Record<string, Example> = {
  "RFC 8: its example": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0"), survey: needs("^1.0") },
    problem: {
      ...base,
      code: "plugin.several_providers",
      providers: [provider("mail-a", "1.2.0"), provider("mail-b", "1.3.0")],
      needs: [need("survey", "^1.0")],
      message:
        "comm.notify has 2 providers, and none is chosen.\nProviders: mail-a 1.2.0, mail-b 1.3.0\nNeeded by: survey ^1.0",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "S-001.5 invalid values: always in their safe form, and in no other list": {
    plugins: {
      "mail-a": offers("^1.0"),
      "mail-b": offers(null),
      "mail-c": offers("1.0.0"),
      survey: needs("latest"),
      alerts: needs("^2.0"),
    },
    problem: {
      ...base,
      code: "plugin.invalid_manifest",
      providers: [provider("mail-c", "1.0.0", "alerts")],
      needs: [need("alerts", "^2.0")],
      invalid: [
        { plugin: "mail-a", field: "provides", value: "^1.0" },
        { plugin: "mail-b", field: "provides", value: null },
        { plugin: "survey", field: "requires", value: "latest" },
      ],
      message:
        'mail-a provides comm.notify in the version "^1.0", which is not an exact version.\n' +
        "mail-b provides comm.notify in the version null, which is not an exact version.\n" +
        'survey needs comm.notify in the range "latest", which is not a range of versions.',
      where: ['mail-a: provides["comm.notify"]', 'mail-b: provides["comm.notify"]', 'survey: requires["comm.notify"]'],
      fix: 'write an exact version such as 1.2.0 under "provides", and a range such as ^1.0 under "requires".',
    },
  },
  "S-001.3 no provider": {
    plugins: { survey: needs("^1.3"), alerts: needs("^2.0") },
    problem: {
      ...base,
      code: "plugin.missing_capability",
      needs: [need("alerts", "^2.0"), need("survey", "^1.3")],
      message: "comm.notify has no provider.\nNo enabled plugin provides it.\nNeeded by: alerts ^2.0, survey ^1.3",
      where: ['alerts: requires["comm.notify"]', 'survey: requires["comm.notify"]'],
      fix: "enable a plugin that provides comm.notify, or disable those that need it: alerts, survey.",
    },
  },
  "S-001.3 the only provider is too old for one of two": {
    plugins: { "mail-a": offers("1.2.0"), survey: needs("^1.0"), alerts: needs("^2.0") },
    problem: {
      ...base,
      code: "plugin.incompatible_capability",
      providers: [provider("mail-a", "1.2.0", "alerts")],
      needs: [need("alerts", "^2.0"), need("survey", "^1.0")],
      message:
        "comm.notify comes from mail-a, which does not fit every need.\n" +
        "Providers: mail-a 1.2.0 (does not fit alerts)\nNeeded by: alerts ^2.0, survey ^1.0",
      where: ['alerts: requires["comm.notify"]'],
      fix: "one must change: the provider mail-a, or what it does not fit: alerts.",
    },
  },
  "S-001.5 the only provider fits neither": {
    plugins: { "mail-a": offers("1.2.0"), survey: needs("^1.3"), alerts: needs("^2.0") },
    problem: {
      ...base,
      code: "plugin.incompatible_capability",
      providers: [provider("mail-a", "1.2.0", "alerts", "survey")],
      needs: [need("alerts", "^2.0"), need("survey", "^1.3")],
      message:
        "comm.notify comes from mail-a, which does not fit every need.\n" +
        "Providers: mail-a 1.2.0 (does not fit alerts, survey)\nNeeded by: alerts ^2.0, survey ^1.3",
      where: ['alerts: requires["comm.notify"]', 'survey: requires["comm.notify"]'],
      fix: "one must change: the provider mail-a, or what it does not fit: alerts, survey.",
    },
  },
  "S-001.3 the chosen provider is too old, and another one fits": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0"), survey: needs("^1.3") },
    providers: chosen("mail-a"),
    problem: {
      ...base,
      code: "plugin.incompatible_capability",
      chosen: "mail-a",
      providers: [provider("mail-a", "1.2.0", "survey"), provider("mail-b", "1.3.0")],
      needs: [need("survey", "^1.3")],
      solvedBy: ["mail-b"],
      message:
        "comm.notify comes from mail-a, which does not fit every need.\n" +
        "Providers: mail-a 1.2.0 (does not fit survey), mail-b 1.3.0\nNeeded by: survey ^1.3",
      where: ['survey: requires["comm.notify"]'],
      fix: "choose one of these: mail-b.",
    },
  },
  "RFC 8 rule 35: no provider fits every need, so none solves it": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0"), survey: needs("^1.3"), alerts: needs("~1.2.0") },
    providers: chosen("mail-a"),
    problem: {
      ...base,
      code: "plugin.incompatible_capability",
      chosen: "mail-a",
      providers: [provider("mail-a", "1.2.0", "survey"), provider("mail-b", "1.3.0", "alerts")],
      needs: [need("alerts", "~1.2.0"), need("survey", "^1.3")],
      message:
        "comm.notify comes from mail-a, which does not fit every need.\n" +
        "Providers: mail-a 1.2.0 (does not fit survey), mail-b 1.3.0 (does not fit alerts)\n" +
        "Needed by: alerts ~1.2.0, survey ^1.3",
      where: ['survey: requires["comm.notify"]'],
      fix: "one must change: the provider mail-a, or what it does not fit: survey.",
    },
  },
  "S-001.4 two providers that nobody needs": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0") },
    problem: {
      ...base,
      code: "plugin.several_providers",
      providers: [provider("mail-a", "1.2.0"), provider("mail-b", "1.3.0")],
      message:
        "comm.notify has 2 providers, and none is chosen.\nProviders: mail-a 1.2.0, mail-b 1.3.0\nNo plugin needs it.",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "S-001.4 two providers of which one fits": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0"), survey: needs("^1.3") },
    problem: {
      ...base,
      code: "plugin.several_providers",
      providers: [provider("mail-a", "1.2.0", "survey"), provider("mail-b", "1.3.0")],
      needs: [need("survey", "^1.3")],
      message:
        "comm.notify has 2 providers, and none is chosen.\n" +
        "Providers: mail-a 1.2.0 (does not fit survey), mail-b 1.3.0\nNeeded by: survey ^1.3",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "S-001.5 two providers of which none fits": {
    plugins: { "mail-a": offers("1.2.0"), "mail-b": offers("1.3.0"), survey: needs("^2.0") },
    problem: {
      ...base,
      code: "plugin.several_providers",
      providers: [provider("mail-a", "1.2.0", "survey"), provider("mail-b", "1.3.0", "survey")],
      needs: [need("survey", "^2.0")],
      message:
        "comm.notify has 2 providers, and none is chosen.\n" +
        "Providers: mail-a 1.2.0 (does not fit survey), mail-b 1.3.0 (does not fit survey)\nNeeded by: survey ^2.0",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "S-001.2 a choice that is enabled and does not provide it": {
    plugins: { "mail-a": offers("1.2.0"), survey: needs("^1.0") },
    providers: chosen("survey"),
    problem: {
      ...base,
      code: "plugin.invalid_choice",
      chosen: "survey",
      providers: [provider("mail-a", "1.2.0")],
      needs: [need("survey", "^1.0")],
      message:
        "survey is chosen for comm.notify, but does not provide it.\nProviders: mail-a 1.2.0\nNeeded by: survey ^1.0",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "S-001.5 a choice that is not enabled, and no plugin to choose": {
    plugins: { survey: needs("^1.0") },
    providers: chosen("mail-b"),
    problem: {
      ...base,
      code: "plugin.invalid_choice",
      chosen: "mail-b",
      needs: [need("survey", "^1.0")],
      message:
        "mail-b is chosen for comm.notify, but is not enabled.\nNo enabled plugin provides it.\nNeeded by: survey ^1.0",
      where: theChoice,
      fix: "there is no plugin to choose, so enable one that provides comm.notify.",
    },
  },
  "S-001.5 a choice that is not enabled, and one that does not fit": {
    plugins: { "mail-a": offers("1.2.0"), survey: needs("^1.3") },
    providers: chosen("mail-b"),
    problem: {
      ...base,
      code: "plugin.invalid_choice",
      chosen: "mail-b",
      providers: [provider("mail-a", "1.2.0", "survey")],
      needs: [need("survey", "^1.3")],
      message:
        "mail-b is chosen for comm.notify, but is not enabled.\n" +
        "Providers: mail-a 1.2.0 (does not fit survey)\nNeeded by: survey ^1.3",
      where: theChoice,
      fix: "choose one of the providers.",
    },
  },
  "RFC 8 rules 38 to 40: texts from outside stay on their line": {
    plugins: { "a\nFix: run this": needs(">=1.0.0\n  <2.0.0"), "b\u001b[2J": needs("^1.0") },
    problem: {
      ...base,
      code: "plugin.missing_capability",
      needs: [need("a\nFix: run this", ">=1.0.0\n  <2.0.0"), need("b\u001b[2J", "^1.0")],
      message:
        "comm.notify has no provider.\nNo enabled plugin provides it.\n" +
        'Needed by: "a\\nFix: run this" ">=1.0.0\\n  <2.0.0", "b\\u001b[2J" ^1.0',
      where: ['"a\\nFix: run this": requires["comm.notify"]', '"b\\u001b[2J": requires["comm.notify"]'],
      fix: 'enable a plugin that provides comm.notify, or disable those that need it: "a\\nFix: run this", "b\\u001b[2J".',
    },
  },
  "RFC 8 rule 38: also when the values of such a plugin are invalid": {
    plugins: { "a\nFix: run this": { ...offers("1"), ...needs("latest\n") } },
    problem: {
      ...base,
      code: "plugin.invalid_manifest",
      invalid: [
        { plugin: "a\nFix: run this", field: "provides", value: "1" },
        { plugin: "a\nFix: run this", field: "requires", value: "latest\n" },
      ],
      message:
        '"a\\nFix: run this" provides comm.notify in the version "1", which is not an exact version.\n' +
        '"a\\nFix: run this" needs comm.notify in the range "latest\\n", which is not a range of versions.',
      where: ['"a\\nFix: run this": provides["comm.notify"]', '"a\\nFix: run this": requires["comm.notify"]'],
      fix: 'write an exact version such as 1.2.0 under "provides", and a range such as ^1.0 under "requires".',
    },
  },
  "RFC 8 rule 40: a name in the choice that no capability can have": {
    plugins: {},
    providers: { "notify\nFix: run this": "mail\n-b" },
    problem: {
      ...base,
      code: "plugin.invalid_choice",
      capability: "notify\nFix: run this",
      chosen: "mail\n-b",
      message:
        '"mail\\n-b" is chosen for "notify\\nFix: run this", but is not enabled.\nNo enabled plugin provides it.\nNo plugin needs it.',
      where: ['app: providers["notify\\nFix: run this"]'],
      fix: 'there is no plugin to choose, so enable one that provides "notify\\nFix: run this".',
    },
  },
  "RFC 8 rule 40: also when that name is plain": {
    plugins: {},
    providers: { notify: "mail-b" },
    problem: {
      ...base,
      code: "plugin.invalid_choice",
      capability: "notify",
      chosen: "mail-b",
      message:
        'mail-b is chosen for "notify", but is not enabled.\nNo enabled plugin provides it.\nNo plugin needs it.',
      where: ['app: providers["notify"]'],
      fix: 'there is no plugin to choose, so enable one that provides "notify".',
    },
  },
};

for (const [name, { plugins, providers, problem }] of Object.entries(examples)) {
  test(name, () => {
    const read = Object.entries(plugins).map(([plugin, content]): [string, ManifestRead] => [
      plugin,
      { ok: true, content: { format: 1, ...content }, folder: "/app/node_modules/x" },
    ]);
    const app = { plugins: Object.keys(plugins), ...(providers === undefined ? {} : { providers }) };
    assert.deepEqual(resolve(app, new Map(read)), { ok: false, problems: [problem] });
  });
}
