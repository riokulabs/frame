import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AppServices,
  type Data,
  makeUse,
  type ServiceDefinition,
  service,
  serviceKind,
  withFakes,
} from "@unpublished/contracts";

const data = {} as Data;
const can = async () => assert.fail();
const appWith = (...services: ServiceDefinition[]): AppServices =>
  serviceKind.prepare(
    services.map((definition) => ({ kind: "service", name: definition.name, owner: "app", file: "a.ts", definition })),
    undefined,
  );

test("a service is made at its first call, once for each piece of code, and two can use each other", async () => {
  let made = 0;
  const counter = service("counter", ({ use }) => {
    made += 1;
    let count = 0;
    return { next: () => (count += 1), viaOther: () => use(other).twice() };
  });
  const other: ServiceDefinition<{ twice(): number }> = service("other", ({ use }) => {
    const { next } = use(counter); // Before either of them is made.
    return { twice: () => next() + next() };
  });
  const app = appWith(counter, other);
  const [one, two] = [makeUse(app, { data, can }), makeUse(app, { data, can })];
  const { next } = one(counter);
  assert.equal(made, 0);
  assert.deepEqual([next(), one(counter).viaOther(), one(counter).next(), made], [1, 5, 4, 1]);
  assert.deepEqual([two(counter).next(), made], [1, 2]);
  assert.equal(await one(counter), await one(counter), "waiting for a service itself gives it");
});

test("use refuses what the app does not have, and a service that is no list of methods or calls itself while it is made", () => {
  const known = service("known", () => ({ go: () => 1 }));
  const wrong = service("wrong", () => ({ go: () => 1, size: 3 }) as never as { go(): number });
  const first: ServiceDefinition<{ go(): number }> = service("first", ({ use }) => {
    const size = use(second).go();
    return { go: () => size };
  });
  const second: ServiceDefinition<{ go(): number }> = service("second", ({ use }) => {
    const size = use(first).go();
    return { go: () => size };
  });
  const use = makeUse(appWith(known, wrong, first, second), { data, can });
  const ofPlugin = service("greeting", () => ({ go: () => 1 }));
  assert.throws(() => use(ofPlugin), {
    code: "service.not_offered",
    message:
      "The app has no service greeting of its own. Those of a plugin are private to it, and one of the app has to be exported from a file in its folders, such as services/.",
  });
  assert.throws(() => use({ go: 1 } as never), { code: "service.not_offered" });
  assert.throws(() => use(wrong).go(), {
    code: "service.invalid",
    message: "The function of the service wrong returned something else than methods: size.",
  });
  assert.throws(() => use(first).go(), { code: "service.circular", message: /^The service first is called while / });
  assert.throws(() => (use(known) as unknown as { stop(): void }).stop(), {
    message: 'The service known has no method "stop". It has: go.',
  });
});

test("a stand-in counts wherever its own app uses the service, and in no other app", () => {
  const price = service("price", () => ({ of: () => 10, currency: () => "EUR" }));
  const invoice = service("invoice", ({ use }) => ({ total: () => use(price).of() * 2 }));
  const real = appWith(price, invoice);
  const fakes = [{ service: price, methods: { of: () => 1 } }];
  const [tested, other] = [makeUse(withFakes(real, fakes), { data, can }), makeUse(real, { data, can })];
  assert.deepEqual([tested(invoice).total(), other(invoice).total()], [2, 20]);
  assert.throws(() => tested(price).currency(), { message: 'The service price has no method "currency". It has: of.' });
  assert.throws(() => withFakes(appWith(invoice), fakes), { code: "service.not_offered" });
});
