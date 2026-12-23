import assert from "node:assert/strict";
import { test } from "node:test";
import { adapter, type Call, calls } from "../src/adapter.ts";
import { memoryStore, user } from "./support/memory-store.ts";

const email = "ana@example.com";
const where = [{ field: "email", value: email }];
const account = { providerId: "credential", userId: user, accountId: user, password: "a hash" };
const refusal = { name: "Error", message: /^Better Auth asked for ".*", which a password does not need\. / };
type Name = Exclude<keyof typeof adapter, "id" | "transaction">;

/** What the adapter does with one request, and what reached the store. */
async function ask(name: Name, request: object) {
  const { store, calls: seen } = memoryStore({ [email]: { id: user, passwordHash: "a hash" } });
  const call: Call = { store };
  const answer = calls.run(call, () => (adapter[name] as (given: object) => Promise<unknown>)(request));
  return { answer, call, seen };
}

test("RFC 45 rule 35: each other call throws, and reaches no store", async () => {
  const others: [Name, object][] = [
    ...(
      ["findMany", "count", "update", "updateMany", "delete", "deleteMany", "consumeOne", "incrementOne"] as const
    ).map((name): [Name, object] => [name, { model: "user", where, update: {}, increment: {} }]),
    ["findOne", { model: "session", where, join: {} }],
    ["findOne", { model: "user", where: [], join: {} }],
    ["findOne", { model: "user", where: [{ field: "id", value: email }], join: {} }],
    ["findOne", { model: "user", where: [{ field: "email", value: 1 }], join: {} }],
    ["findOne", { model: "user", where: [...where, { field: "id", value: user }], join: {} }],
    ["findOne", { model: "user", where: [{ field: "email", value: email, operator: "contains" }], join: {} }],
    ["findOne", { model: "user", where: [{ field: "email", value: email, mode: "insensitive" }], join: {} }],
    ["findOne", { model: "user", where, join: { session: true } }],
    ["findOne", { model: "user", where, join: {}, select: ["id"] }],
    ["create", { model: "verification", data: { email } }],
    ["create", { model: "user", data: {} }],
    ["create", { model: "account", data: { ...account, providerId: "github" } }],
    ["create", { model: "account", data: { ...account, accountId: "somebody else" } }],
    ["create", { model: "account", data: { ...account, password: undefined } }],
    ["create", { model: "session", data: { userId: user } }],
  ];
  for (const [name, request] of others) {
    const { answer, call, seen } = await ask(name, request);
    await assert.rejects(answer, refusal, JSON.stringify([name, request]));
    assert.ok(call.failure, "the provider has to hear of it, also when the library hides it");
    assert.deepEqual(seen, []);
  }
});

test("a refusal does not show the address", async () => {
  const { answer } = await ask("findOne", { model: "session", where, join: {} });
  await assert.rejects(answer, (error: Error) => !error.message.includes("ana"));
});

test("the hash is given only when the library asks for it", async () => {
  const found = async (join: object) => (await ask("findOne", { model: "user", where, join })).answer;
  const ana = { id: user, email, name: "", emailVerified: true };
  assert.deepEqual(await found({}), ana);
  assert.deepEqual(await found({ account: true }), { ...ana, account: [{ id: user, ...account }] });
});

test("a call that comes after its request reaches no store", async () => {
  await assert.rejects(adapter.findOne({ model: "user", where }), { name: "TypeError" });
});
