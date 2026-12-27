import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { comparePlugin } from "../../src/load/compare-plugin.ts";
import { contributionsOf } from "../../src/load/contributions.ts";

type Fields = Record<string, unknown>;
/** So long that only its beginning would be shown. */
const secret = "0123456789".repeat(300);
const compare = (code: Fields, manifest: Fields, name = "mail") =>
  comparePlugin(
    {
      ...{ name, code: { key: "mail", ...code }, brought: contributionsOf("mail", code) },
      manifest: { format: 1, framework: "~0.0.0", key: "mail", module: "./index.js", ...manifest },
    },
    (text) => text.includes(secret),
  );

const ifYours = (what: string) => `if the plugin is yours, ${what}. Otherwise tell its author.`;
const mismatch = (place: string, message: string, what: string): LoadProblem => ({
  code: "plugin.manifest_mismatch",
  plugins: ["mail"],
  message,
  where: [`mail: ${place}`],
  fix: ifYours(what),
});
const differs = (
  place: string,
  code: string,
  manifest: string,
  what = `write the same at ${place} in its code and in plugin.manifest.json`,
) => mismatch(place, `The code of mail has ${code} at ${place}, and its manifest has ${manifest}.`, what);
/** An entry that only one side has. `entry` is what has to be written on the other. */
const onlyInCode = (field: string, name: string, shown: string, entry: string) =>
  differs(
    `${field}[${name}]`,
    shown,
    "nothing",
    `add ${entry} to "${field}" in plugin.manifest.json, or take it out of its code`,
  );
const onlyInManifest = (field: string, name: string, shown: string, entry: string) =>
  differs(
    `${field}[${name}]`,
    "nothing",
    shown,
    `add ${entry} to "${field}" in its code, or take it out of plugin.manifest.json`,
  );
const notProvided = (name: string) =>
  mismatch(
    `services["${name}"]`,
    `The code of mail has a service for ${name}, and its manifest does not provide this capability.`,
    `add "${name}": "<version>" to "provides" in plugin.manifest.json and in its code, or take the service out`,
  );
const unknownInCode = (field: string) =>
  mismatch(
    field,
    `The code of mail has the field ${field}, which no plugin has. It would have no effect.`,
    `take ${field} out of its code`,
  );
const unknownInManifest = (field: string): LoadProblem => ({
  ...mismatch(
    field,
    `The manifest of mail has the field ${field}, which this version of the framework does not know.`,
    "",
  ),
  fix: `use a version of the framework that knows the field, or, if the plugin is yours, take ${field} out of plugin.manifest.json. Otherwise tell its author.`,
});
const noService = (name: string, found: string): LoadProblem => ({
  code: "plugin.manifest_mismatch",
  plugins: ["mail"],
  message: `The manifest of mail provides ${name}, but ${found}.`,
  where: [`mail: provides["${name}"]`],
  fix: ifYours(
    `write the service in its code as a plain object with its methods, no instance of a class, or take "${name}" out of "provides"`,
  ),
});
const missing = "its code has no service for it";
const unusable = "the service in its code is no plain object with methods";

const service = { send: () => "sent" };

test("S-011.4, RFC 9 rule 35: code and manifest that say the same", () => {
  const services = { "comm.notify": service, "comm.sms": Object.assign(Object.create(null) as object, service) };
  assert.deepEqual(
    compare(
      { provides: { "comm.notify": "1.0.0", "comm.sms": "2.0.0" }, requires: {}, services, start() {}, stop() {} },
      {
        provides: { "comm.sms": "2.0.0", "comm.notify": "1.0.0" },
        settings: {},
        schema: [],
        extends: { ticket: ["skip"] },
      },
    ),
    [],
  );
  assert.deepEqual(compare({}, { provides: {}, requires: {} }), []);
});

test("S-011.4, RFC 9 rule 35: each difference is one problem that shows both sides", () => {
  const services = { "comm.notify": service };
  const both = { provides: { "comm.notify": "1.0.0" } };
  const cases: [code: Fields, manifest: Fields, expected: LoadProblem[]][] = [
    [{ key: "mail-b" }, {}, [differs("key", "mail-b", "mail")]],
    [{ key: undefined }, {}, [differs("key", "nothing", "mail")]],
    [{ key: null }, {}, [differs("key", "null", '"mail"')]],
    [{ provides: { "comm.notify": "1.1.0" }, services }, both, [differs('provides["comm.notify"]', "1.1.0", "1.0.0")]],
    [{ services }, both, [onlyInManifest("provides", '"comm.notify"', "1.0.0", '"comm.notify": "1.0.0"')]],
    [both, {}, [onlyInCode("provides", '"comm.notify"', "1.0.0", '"comm.notify": "1.0.0"')]],
    [
      { requires: { "ai.model": "^1.0" } },
      { requires: { "ai.model": "^1.0.0" } },
      [differs('requires["ai.model"]', "^1.0", "^1.0.0")],
    ],
    [{ requires: { "ai.model": 1 } }, { requires: { "ai.model": "1" } }, [differs('requires["ai.model"]', "1", '"1"')]],
    [{ requires: { "ai.model": "1" } }, {}, [onlyInCode("requires", '"ai.model"', "1", '"ai.model": "1"')]],
    [{}, { requires: { "ai.model": "1" } }, [onlyInManifest("requires", '"ai.model"', "1", '"ai.model": "1"')]],
    [{ requires: null }, {}, [differs("requires", "null", "nothing")]],
    [{ requires: ["ai.model"] }, { requires: {} }, [differs("requires", '["ai.model"]', "{}")]],
  ];
  for (const [code, manifest, expected] of cases) {
    assert.deepEqual(compare(code, manifest), expected, expected[0]?.message);
  }
});

test("S-011.4, RFC 9 rules 36 and 37: services against what the manifest provides, each rule for itself", () => {
  assert.deepEqual(compare({ services: { "comm.fax": service } }, {}), [notProvided("comm.fax")]);
  assert.deepEqual(compare({ provides: { "comm.fax": "1.0.0" }, services: { "comm.fax": service } }, {}), [
    onlyInCode("provides", '"comm.fax"', "1.0.0", '"comm.fax": "1.0.0"'),
    notProvided("comm.fax"),
  ]);
  assert.deepEqual(compare({}, { provides: { "comm.notify": "1.0.0" } }), [
    onlyInManifest("provides", '"comm.notify"', "1.0.0", '"comm.notify": "1.0.0"'),
    noService("comm.notify", missing),
  ]);
  class Mailer {
    send = () => "sent";
  }
  const provides = { "comm.notify": "1.0.0" };
  assert.deepEqual(compare({ provides }, { provides }), [noService("comm.notify", missing)]);
  for (const unfit of [
    null,
    [service.send],
    new Mailer(),
    {},
    { send: "sent" },
    Object.create(service),
    service.send,
  ]) {
    assert.deepEqual(compare({ provides, services: { "comm.notify": unfit } }, { provides }), [
      noService("comm.notify", unusable),
    ]);
  }
});

test("S-011.4, RFC 9 rules 38 and 39: a field that neither side may have is one problem", () => {
  assert.deepEqual(compare({ subscribes: {} }, {}), [unknownInCode("subscribes")]);
  assert.deepEqual(compare({}, { subscribes: {} }), [unknownInManifest("subscribes")]);
  assert.deepEqual(compare({ subscribes: {} }, { subscribes: {} }), [unknownInCode("subscribes")]);
  assert.deepEqual(compare({ settings: {} }, { start: null, $schema: "x" }), [
    unknownInCode("settings"),
    unknownInManifest("$schema"),
    unknownInManifest("start"),
  ]);
});

test("RFC 9 rules 35 to 39: a field with the value undefined is absent", () => {
  const nothing = { "comm.fax": undefined };
  const fields = { provides: nothing, requires: undefined, subscribes: undefined };
  assert.deepEqual(compare({ ...fields, services: nothing }, fields), []);
});

test("RFC 8 rule 49: only own entries count", () => {
  const provides = { constructor: "1.0.0" };
  assert.deepEqual(compare({ provides, services: { toString: service } }, {}), [
    onlyInCode("provides", '"constructor"', "1.0.0", '"constructor": "1.0.0"'),
    notProvided("toString"),
  ]);
  assert.deepEqual(compare({ provides }, { provides }), [noService("constructor", missing)]);
});

test("RFC 9 rules 40, 42 and 45: everything in one run, by rule and then by name, in its safe form", () => {
  const code = {
    ...{ zoo: 1, key: "other", ant: 1, services: { b: service, a: service } },
    ...{ requires: { m: "1", a: "1" }, provides: { z: "1.0.0", "line\nbreak": "1\n0" } },
  };
  const manifest = { bee: 1, provides: { y: "1.0.0", x: "1.0.0" } };
  assert.deepEqual(compare(code, manifest), [
    differs("key", "other", "mail"),
    onlyInCode("requires", '"a"', "1", '"a": "1"'),
    onlyInCode("provides", '"line\\nbreak"', '"1\\n0"', '"line\\nbreak": "1\\n0"'),
    onlyInCode("requires", '"m"', "1", '"m": "1"'),
    onlyInManifest("provides", '"x"', "1.0.0", '"x": "1.0.0"'),
    onlyInManifest("provides", '"y"', "1.0.0", '"y": "1.0.0"'),
    onlyInCode("provides", '"z"', "1.0.0", '"z": "1.0.0"'),
    notProvided("a"),
    notProvided("b"),
    noService("x", missing),
    noService("y", missing),
    unknownInCode("ant"),
    unknownInCode("zoo"),
    unknownInManifest("bee"),
  ]);
  assert.deepEqual(compare({ "a\u200b": 1 }, {}), [unknownInCode('"a\\u200b"')]);
  const [problem] = compare({ subscribes: 1 }, {}, "m\nail");
  assert.deepEqual([problem?.plugins, problem?.where], [["m\nail"], ['"m\\nail": subscribes']]);
});

test("RFC 9 rule 40: code that throws when it is read is a problem of its plugin, and never an exception", () => {
  const throwing = (name: string) =>
    Object.defineProperty({}, name, {
      enumerable: true,
      get() {
        throw new Error("read");
      },
    });
  const provides = { "comm.notify": "1.0.0" };
  const cannotBeRead = "a value that cannot be read";
  assert.deepEqual(compare({ provides: throwing("comm.notify"), services: throwing("comm.notify") }, { provides }), [
    differs('provides["comm.notify"]', cannotBeRead, "1.0.0"),
    noService("comm.notify", unusable),
  ]);
  assert.deepEqual(compare({ provides, services: { "comm.notify": throwing("send") } }, { provides }), [
    noService("comm.notify", unusable),
  ]);
  const closed = Proxy.revocable({}, {});
  closed.revoke();
  const hidden = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error("read");
      },
    },
  );
  for (const services of [closed.proxy, hidden]) {
    assert.deepEqual(compare({ provides, services }, { provides }), [noService("comm.notify", missing)]);
  }
  assert.equal(compare({ provides: closed.proxy }, { provides }).length, 2);
});

test("S-057.4 a secret that a plugin uses as a name or a value is not shown, and the other problems are", () => {
  const leftOut: LoadProblem = {
    code: "plugin.manifest_mismatch",
    plugins: ["mail"],
    message: "The text of the problem is left out, because it contains a secret.",
    where: ["mail"],
    fix: ifYours("take the secret out of it. Then the problem is shown"),
  };
  const service = { send() {} };
  const cases: Readonly<Record<string, Fields>> = {
    "the name of an action": { contributes: [{ kind: "action", name: secret }] },
    "two names of actions": { contributes: ["a", "b"].map((name) => ({ kind: "action", name: name + secret })) },
    "the name of a service": { services: { [secret]: service } },
    "a capability": { provides: { [secret]: "1.0.0" } },
    "a version": { provides: { "comm.notify": secret } },
    "a value in place of a version": { requires: { "comm.notify": { a: [1n, secret] } } },
    "a value in place of a list": { provides: [secret] },
    "the key": { key: secret },
    "an unknown field": { [secret]: 1 },
    "the ID of a hook": { contributes: [{ kind: "hook", id: secret }] },
    "a role": { contributes: [{ kind: "role", name: secret }] },
  };
  for (const [what, code] of Object.entries(cases)) {
    assert.deepEqual(compare(code, {}), [leftOut], what);
  }
  assert.deepEqual(compare({}, { [secret]: 1 }), [leftOut]);
  const [hook, wait] = [{ id: "mail.a", on: "ticket.close" }, { on: "ticket.wait" }];
  assert.deepEqual(compare({ contributes: [{ kind: "hook", ...hook, on: secret }] }, { hooks: [hook] }), [leftOut]);
  assert.deepEqual(compare({ contributes: [{ kind: "hook", ...hook, calls: ["a", secret] }] }, { hooks: [hook] }), [
    leftOut,
  ]);
  assert.deepEqual(
    compare({ contributes: [{ kind: "hook", ...hook, id: secret }] }, { hooks: [{ ...wait, id: secret }] }),
    [leftOut],
  );
  assert.deepEqual(compare({ contributes: [secret, "mail.send"].map((name) => ({ kind: "action", name })) }, {}), [
    leftOut,
    mismatch(
      'actions["mail.send"]',
      "The code of mail has the action mail.send, and its manifest does not name it.",
      'add "mail.send" to "actions" in plugin.manifest.json, or take it out of its code',
    ),
  ]);
});

test("(S) a list of the old form stops the start with the new form in the text, and with nothing else", () => {
  const guard = { kind: "hook", id: "mail.guard", on: "ticket.close", at: "before", run() {} };
  assert.deepEqual(compare({ hooks: [guard], jobs: [] }, { hooks: [{ ...guard, run: undefined }] }), [
    mismatch(
      "hooks, jobs",
      'The code of mail has the old form with "hooks", "jobs". The framework no longer reads that, so nothing in it would have an effect.',
      "write all of its actions, hooks and jobs into one list: definePlugin({ key: ..., contributes: [closeTicket, onHold] })",
    ),
  ]);
});

test("(S) what a plugin may not bring stops the start", () => {
  const kinds = ["role", "restriction", "attribute", "around", "extend", "replace", "remove"];
  for (const kind of kinds) {
    assert.deepEqual(compare({ contributes: [{ kind, name: "agent" }] }, {}), [
      mismatch(
        "contributes[0]",
        `The code of mail brings the ${kind} "agent", and a plugin cannot bring one.`,
        "take it out. If the app needs it, it stands in the code of the app",
      ),
    ]);
  }
});

test("(S) the manifest states what each route may do, and an update that opens one or lets it change more stops the start", () => {
  const named = (kind: string, name: string) => ({ kind, name, create() {} });
  const route = (written: Fields, name = "POST /surveys") => ({ kind: "route", name, written });
  const written = { runsAs: "mail.system", action: "survey.answer", writes: ["survey"], handle() {} };
  const { handle: _, ...said } = written;
  const stated = { routes: [{ name: "POST /surveys", ...said }], services: ["pricing"], singletons: ["client"] };
  const [service, client] = [named("service", "pricing"), named("singleton", "client")];
  const same = { contributes: [route(written), service, client] };
  assert.deepEqual(compare(same, stated), []);

  const place = 'routes["POST /surveys"]';
  const changed: [written: Fields, difference: LoadProblem][] = [
    [{ from: "anyone" }, differs(`${place}.from`, "anyone", "nothing")],
    [{ from: { scheme: {}, secret: "setting:key" } }, differs(`${place}.from`, "signed", "nothing")],
    [{ runsAs: "mail.other" }, differs(`${place}.runsAs`, "mail.other", "mail.system")],
    [{ writes: ["survey", "ticket"] }, differs(`${place}.writes`, "survey, ticket", "survey")],
    [{ writes: [] }, differs(`${place}.writes`, "an empty list", "survey")],
    [{ calls: ["ticket.close"] }, differs(`${place}.calls`, "ticket.close", "nothing")],
  ];
  for (const [more, difference] of changed) {
    const code = { contributes: [route({ ...written, ...more }), service, client] };
    assert.deepEqual(compare(code, stated), [difference]);
  }
  const hiding = Object.defineProperty({ ...written }, "from", { get: () => undefined });
  assert.deepEqual(compare({ contributes: [route(hiding), service, client] }, stated), [
    differs(`${place}.from`, "a getter", "nothing"),
  ]);

  const hidden = Object.defineProperty({ kind: "route", name: "POST /surveys" }, "written", { get: () => written });
  assert.deepEqual(compare({ contributes: [hidden] }, { routes: [{ name: "POST /surveys" }] }), [
    differs(`${place}.from`, "a getter", "nothing"),
  ]);

  const oneSide = (field: string, name: string, isInCode: boolean) => {
    const what = field.slice(0, -1);
    return isInCode
      ? mismatch(
          `${field}["${name}"]`,
          `The code of mail has the ${what} ${name}, and its manifest does not name it.`,
          `add "${name}" to "${field}" in plugin.manifest.json, or take it out of its code`,
        )
      : mismatch(
          `${field}["${name}"]`,
          `The manifest of mail names the ${what} ${name}, and its code does not have it.`,
          `take "${name}" out of "${field}" in plugin.manifest.json, or add the ${what} to its code`,
        );
  };
  const otherMethod = { contributes: [route(written, "PUT /surveys"), service, client] };
  assert.deepEqual(compare(otherMethod, stated), [
    oneSide("routes", "POST /surveys", false),
    oneSide("routes", "PUT /surveys", true),
  ]);
  assert.deepEqual(compare({ contributes: [route(written)] }, { ...stated, singletons: undefined }), [
    oneSide("services", "pricing", false),
  ]);
  assert.deepEqual(compare({ contributes: [client] }, {}), [oneSide("singletons", "client", true)]);
  // Nobody writes a line of their own into the problem.
  const [forged] = compare({ contributes: [route({}, "GET /a\nerror plugin.fine")] }, {});
  assert.doesNotMatch(`${forged?.message}${forged?.where}${forged?.fix}`, /\n/u);
});
