// What the code of an app can get into its log, and what not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Log, noMeasure, shown } from "@unpublished/contracts";
import { type AppEntry, makeAppLog } from "../../src/observe/observe.ts";
import { addTexts } from "../../src/prepare/written-texts.ts";

const secret = "s3cret-of-the-app";
const id = "019b0000-0000-7000-8000-0000000000aa";
const names = ["invoice", "status", "salary", "count", "to", "error", "big", "other"];

/** Whatever is wrong for the types still compiles after `any`, so the tests give it like that. */
function logging(texts: readonly string[], options: { readonly mayShow?: boolean } = {}) {
  const entries: AppEntry[] = [];
  const leftOut: unknown[] = [];
  const log = makeAppLog({
    known: {
      ...{ texts: new Set(texts), names: new Set(names), words: new Set(["paid", "invoice.create"]) },
      personalWords: new Set(["pregnant"]),
      isPersonal: (name) => name === "salary",
      holdsSecret: (text) => text.includes(secret),
      show: () => ({ at: ["routes/pay.ts:7:3"] }),
    },
    mayShow: true,
    isDevelopment: true,
    write(entry, more) {
      entries.push(entry);
      leftOut.push(more);
    },
    ...options,
  });
  return { entries, leftOut, log: log as unknown as Record<keyof Log, (text: unknown, values?: unknown) => void> };
}

test("(S) S-057.4 what a customer typed is not in the log, whatever way the code takes", () => {
  const { entries, log } = logging(["paid", "pregnant"]);
  const typed = "ana@example.com";
  log.info(`paid by ${typed}`);
  log.info("paid", { to: typed, [typed]: 1, invoice: id, status: "paid" });
  // An option of a field about a person stands in the code too, and says something about them.
  log.info("pregnant", { invoice: id });
  // The numbers of two cards, a field about a person, and such an option under the name of another field.
  log.info("paid", { count: 30569309025904, big: 4111111111111111n, salary: 5000, other: "pregnant" });
  log.info("paid", { invoice: { typed }, status: [typed], count: Number.NaN });
  log.info("paid", typed);
  assert.deepEqual(entries, [
    { level: "info", at: "routes/pay.ts:7:3" },
    { level: "info", text: "paid", values: { invoice: id, status: "paid" }, leftOut: 2 },
    { level: "info", at: "routes/pay.ts:7:3", values: { invoice: id } },
    { level: "info", text: "paid", leftOut: 4 },
    { level: "info", text: "paid", leftOut: 3 },
    { level: "info", text: "paid", leftOut: 1 },
  ]);
});

test("(S) S-057.4 a secret of the app is not in the log, also with shown and in the middle of a text", () => {
  const { entries, log } = logging(["paid", `with ${secret}`]);
  log.warn(`with ${secret}`, { to: shown(`${"a".repeat(300)} ${secret}`), status: secret });
  log.warn("paid", { to: shown(`${"b".repeat(199)}\u{1F600}`) });
  assert.deepEqual(entries, [
    { level: "warn", at: "routes/pay.ts:7:3", leftOut: 2 },
    { level: "warn", text: "paid", values: { to: "b".repeat(199) }, shown: ["to"] },
  ]);
});

test("(S) S-057.4 the window of development shows what production leaves out, but no secret, and the entry has none of it", () => {
  const { entries, leftOut, log } = logging(["paid"]);
  log.info("paid by Ana", { to: "Ana", other: { deep: [secret] }, status: `with ${secret}`, count: 1, [secret]: 1 });
  // What holds its content where nobody sees it, and a text that is longer than what is shown.
  const long = `${"a".repeat(300)}${secret}`;
  log.info("paid", { key: shown(secret), url: new URL(`http://${secret}@a.example`), long });
  assert.deepEqual(entries, [
    { level: "info", at: "routes/pay.ts:7:3", values: { count: 1 }, leftOut: 4 },
    { level: "info", text: "paid", leftOut: 3 },
  ]);
  assert.deepEqual(leftOut, [
    {
      text: "'paid by Ana'",
      values: [
        { name: "to", value: "'Ana'" },
        { name: "other", value: "[not shown]" },
        { name: "status", value: "[not shown]" },
        { name: "[not shown]", value: "1" },
      ],
    },
    {
      values: [
        { name: "key", value: "[not shown]" },
        { name: "url", value: "'[object]'" },
        { name: "long", value: "[not shown]" },
      ],
    },
  ]);
});

test("(S) S-057.4 a plugin cannot show a text", () => {
  const { entries, log } = logging(["paid"], { mayShow: false });
  log.info("paid", { to: shown("ana@example.com") });
  assert.deepEqual(entries, [{ level: "info", text: "paid", leftOut: 1 }]);
});

test("S-057.4 log never fails, and runs no code of what it gets", () => {
  const { entries, log } = logging(["paid"]);
  const circle: Record<string, unknown> = { count: 1 };
  circle["other"] = circle;
  const trap = {
    get status() {
      return assert.fail("a getter ran");
    },
  };
  log.error("paid", trap);
  log.error("paid", circle);
  log.error("paid", new Proxy({}, { ownKeys: () => assert.fail("a proxy ran") }));
  log.error("paid", { error: new Error("ana@example.com") });
  assert.deepEqual(entries, [
    { level: "error", text: "paid", leftOut: 1 },
    { level: "error", text: "paid", values: { count: 1 }, leftOut: 1 },
    { level: "error", text: "paid", leftOut: 1 },
    { level: "error", text: "paid", error: { at: ["routes/pay.ts:7:3"] } },
  ]);
});

test("S-057.4 a text is found as JavaScript reads it, and never one that was put together", () => {
  const code = String.raw`// it's a comment
    const quote = /["']/u; log.info("it's \"done\"\n"); log.info('gr\u00fc\x6e \u{1F600}');
    log.info(${"`"}two
lines${"`"}); log.info(${"`"}paid by ${"$"}{name}${"`"});${'log.info("mini");'}`;
  const texts = new Set<string>();
  addTexts(code, texts);
  for (const text of ['it\'s "done"\n', "grün \u{1F600}", "two\nlines", "mini"]) {
    assert.ok(texts.has(text), text);
  }
  assert.ok(![...texts].some((text) => text.startsWith("paid by")));
});

test("a file with one long text and many quotes in it does not hold up the start", () => {
  const texts = new Set<string>();
  const began = performance.now();
  addTexts(`JSON.parse("${'{\\"a\\":1}'.repeat(100_000)}"); log.info("paid")`, texts);
  assert.ok(performance.now() - began < 5_000);
  assert.ok(texts.has("paid"));
});

test("the methods that a client adds to its promise do not compile behind `measure`, because they are gone there", async () => {
  const client = () => Object.assign(Promise.resolve("paid"), { json: () => "paid" });
  const given = noMeasure("bank", client);
  // @ts-expect-error The whole call belongs into the function.
  void given.json;
  assert.equal(await given, "paid");
});
