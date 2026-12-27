// What an app makes once: when, how often, and when it is closed. The definitions are made up here, and the clock is moved.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { type TestContext, test } from "node:test";
import {
  noLog,
  noMeasure,
  type SecretReference,
  type Settings,
  type SingletonDefinition,
  singleton,
  singletonKind,
} from "@unpublished/contracts";
import { makeSingletons, type SingletonOptions } from "../../src/open/singletons.ts";

/** Stands for a request that is running. */
const request = new AsyncLocalStorage<string>();
const never = () => new Promise<never>(() => {});
const over = () => new AbortController().signal;
const turn = () => new Promise((resolve) => process.nextTick(() => queueMicrotask(() => resolve(undefined))));
/** Lets everything run that waits for no timer. */
async function settle(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await turn();
  }
}
const none = { services: [], isSecretReference: () => true, secrets: new Map() };
const entryOf = (definition: SingletonDefinition) => ({
  ...{ kind: "singleton", name: definition.name, owner: "app", file: "services/all.ts", definition },
});
const appWith = (
  known: readonly SingletonDefinition[],
  fakes: SingletonOptions["fakes"] = [],
  failed: SingletonOptions["failed"] = () => {},
) =>
  makeSingletons({
    failed,
    ...{
      known: singletonKind.prepare(known.map(entryOf), none),
      settingsOf: () => assert.fail(),
      secrets: new Map(),
      fakes,
      outsideRequests: (run) => request.exit(run),
    },
    show: () => ({ at: ["services/search.ts:1:1"] }),
    logOf: () => noLog,
    measure: noMeasure,
  });
const withClock = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout"] });
const codeOf = async (use: () => unknown) => {
  try {
    await use();
    return undefined;
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : String(error);
  }
};

test("it is made once for everybody, and again at the next use if that failed", async () => {
  for (const isAsync of [false, true]) {
    let made = 0;
    let isBroken = true;
    const make = () => {
      made += 1;
      if (isBroken) {
        throw new Error("no answer");
      }
      return { number: made };
    };
    const search = singleton("search", { create: (): object => (isAsync ? turn().then(make) : make()) });
    const app = appWith([search]);
    const twenty = () => Promise.all(Array.from({ length: 20 }, () => codeOf(() => app.give(search))));
    assert.deepEqual(new Set(await twenty()), new Set(["Error: no answer"]));
    assert.equal(made, isAsync ? 1 : 20); // Without waiting, each use is over before the next one begins.
    [made, isBroken] = [0, false];
    assert.deepEqual([new Set(await twenty()), made], [new Set([undefined]), 1]);
    assert.equal(app.give(search), app.give(search));
    // Another app in the same process has its own.
    assert.notEqual(await appWith([search]).give(search), await app.give(search));
    assert.equal(made, 2);
  }
  // Whatever goes wrong in it later does not belong to the request that asked first.
  const inside: unknown[] = [];
  const seen = () => void inside.push(request.getStore());
  const apart = singleton("apart", { create: () => ({ made: seen() }), close: seen });
  const app = appWith([apart]);
  await request.run("the first one", async () => {
    app.give(apart);
    await app.close(over());
  });
  assert.deepEqual(inside, [undefined, undefined]);
  const text = singleton("text", { create: () => "text" as unknown as object });
  assert.equal(await codeOf(() => appWith([text]).give(text)), "service.invalid");
  assert.equal(appWith([]).give(text), undefined);
});

test("after ten seconds, making it has failed, and what comes later is closed", async (t) => {
  withClock(t);
  const closed: unknown[] = [];
  const answers = [Promise.withResolvers<object>(), Promise.withResolvers<object>()];
  let made = 0;
  const slow = singleton("slow", {
    create: () => answers[made++]?.promise ?? assert.fail(),
    close: (client) => void closed.push(client),
  });
  const failures: string[] = [];
  const app = appWith([slow], [], (name) => failures.push(name));
  const first = codeOf(() => app.give(slow));
  t.mock.timers.tick(9_999);
  await settle();
  const second = codeOf(() => app.give(slow));
  assert.equal(made, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(await Promise.all([first, second]), ["service.too_slow", "service.too_slow"]);
  const third = app.give(slow);
  const [late, good] = [{ is: "late" }, { is: "good" }];
  answers[0]?.resolve(late);
  answers[1]?.resolve(good);
  assert.equal(await third, good);
  await settle();
  assert.deepEqual([made, closed, failures], [2, [late], ["slow"]]);
  // While the other program hangs, each ten seconds bring one more. At the stop they take no time from the others.
  const answersAtLast = Promise.withResolvers<object>();
  const attempts = [answersAtLast.promise, never(), never(), never(), never(), never(), never(), never(), never()];
  const hangs = singleton("hangs", {
    create: () => attempts.shift() ?? assert.fail(),
    close: (client) => void closed.push(client),
  });
  const before = singleton("before", { create: () => ({ is: "before" }), close: (client) => void closed.push(client) });
  const stopped = appWith([before, hangs]);
  stopped.give(before);
  while (attempts.length > 0) {
    const attempt = codeOf(() => stopped.give(hangs));
    t.mock.timers.tick(10_000);
    assert.equal(await attempt, "service.too_slow");
  }
  closed.length = 0;
  const stop = stopped.close(over());
  await settle();
  assert.deepEqual(closed, [{ is: "before" }]);
  answersAtLast.resolve({ is: "there at last" });
  await settle();
  t.mock.timers.tick(5_000);
  assert.deepEqual(
    [(await stop).map(({ code }) => code), closed.slice(1)],
    [["service.close_failed"], [{ is: "there at last" }]],
  );
});

test("at the stop, all are closed, the last one made first, and one that throws or hangs keeps none open", async (t) => {
  withClock(t);
  const events: string[] = [];
  const ready = Promise.withResolvers<object>();
  const known = (name: string, close: () => unknown, create: () => object = () => ({ name })) =>
    singleton(name, {
      create,
      close: (client: object) => {
        events.push(`${name} closes ${JSON.stringify(client)}`);
        return close();
      },
    });
  const [first, throws, hangs, unused] = [
    known("first", () => {}),
    known("throws", () => assert.fail("The password is hunter2")),
    known("hangs", never),
    known("unused", () => {}),
  ];
  const waits = known(
    "waits",
    () => {},
    async () => ready.promise,
  );
  const app = appWith([first, throws, hangs, unused, waits]);
  for (const one of [first, throws, hangs, waits]) {
    app.give(one);
  }
  const problems = app.close(over());
  await settle();
  assert.deepEqual(events, []); // The last one is still being made.
  assert.deepEqual(await Promise.all([first, unused, waits].map((one) => codeOf(() => app.give(one)))), [
    "service.closed",
    "service.closed",
    "service.closed",
  ]);
  t.mock.timers.tick(4_000);
  ready.resolve({ is: "ready" });
  await settle();
  t.mock.timers.tick(4_999);
  await settle();
  assert.deepEqual(events, ['waits closes {"is":"ready"}', 'hangs closes {"name":"hangs"}']);
  t.mock.timers.tick(1);
  const said = await problems;
  assert.deepEqual(events.slice(2), ['throws closes {"name":"throws"}', 'first closes {"name":"first"}']);
  assert.deepEqual(
    said.map(({ code, message }) => [code, message]),
    [
      [
        "service.close_failed",
        "The singleton hangs could not be closed.\nIt had not finished in time: 5000 milliseconds.",
      ],
      ["service.close_failed", "The singleton throws could not be closed.\nIts function close gave an error."],
    ],
  );
});

test("a stand-in takes its place in its own app alone, and the real one is never made or closed", async () => {
  const secrets: Readonly<Record<string, SecretReference>> = { url: "env:NOT_THERE" };
  const real = singleton("real", { secrets, create: () => assert.fail("made"), close: () => assert.fail("closed") });
  const standIn = { search: () => "found" };
  const app = appWith([real], [{ singleton: real, given: standIn }]);
  assert.equal(app.give(real), standIn);
  assert.deepEqual(await app.close(over()), []);
  assert.match(String(await codeOf(() => appWith([real]).give(real))), /without the secret url/u);
  assert.equal(await codeOf(() => appWith([], [{ singleton: real, given: standIn }])), "service.not_offered");
});

test("(S) a singleton of a plugin is made once with the settings of its plugin, is closed at the stop, and is private", async () => {
  const closed: unknown[] = [];
  const made: string[] = [];
  const client = singleton("client", {
    create({ settings }) {
      made.push(settings.get<string>("url"));
      return { url: settings.get<string>("url") };
    },
    close: ({ url }) => closed.push(url),
  });
  // The loader gives a copy, and the code of the plugin holds the original.
  const ofPlugin = (owner: string) => ({ ...entryOf({ ...client }), owner, original: client });
  const settingsOf = (plugin: string) => ({ get: (name: string) => `${name} of ${plugin}` }) as Settings;
  const app = makeSingletons({
    ...{ known: singletonKind.prepare([ofPlugin("a")], none), settingsOf, secrets: new Map(), fakes: [] },
    ...{
      outsideRequests: (run) => run(),
      show: () => ({ at: [] }),
      logOf: () => noLog,
      measure: noMeasure,
      failed: () => assert.fail(),
    },
  });
  assert.equal(app.give(client, "a"), app.give(client, "a"));
  assert.deepEqual(made, ["url of a"]);
  assert.deepEqual(
    [app.give(client), app.give(client, "b"), app.give({ ...client }, "a")],
    [undefined, undefined, undefined],
  );
  assert.deepEqual([await app.close(over()), closed], [[], ["url of a"]]);

  const codesOf = (...entries: Parameters<typeof singletonKind.check>[0]) =>
    singletonKind.check(entries, none).map(({ code, message }) => [code, message]);
  const secret = singleton("client", { secrets: { url: "env:SECRET_OF_THE_APP" }, create: () => ({}) });
  const [refused, ...others] = codesOf({ ...entryOf(secret), owner: "a" });
  assert.deepEqual(refused, [
    "service.invalid",
    "The singleton client of the plugin a names secrets, and only the app can do that.",
  ]);
  assert.deepEqual(others, []);
  assert.deepEqual(codesOf(ofPlugin("a"), { ...ofPlugin("b"), original: secret }), []); // Each has a name of its own.
  assert.deepEqual(codesOf(ofPlugin("a"), entryOf(client)), [
    [
      "service.not_offered",
      "The singleton client stands in the code of several: a, app. Those of a plugin are private to it.",
    ],
  ]);
});
