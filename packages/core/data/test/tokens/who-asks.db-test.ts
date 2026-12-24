// RFC 39 rules 6 to 11: whoever comes with a token is known by it, or hears why not.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { type TestContext, test } from "node:test";
import type { Asker } from "@unpublished/access";
import { type Session, stored } from "@unpublished/database";
import { roleStore } from "../../src/roles/roles.ts";
import { makeRecordStore } from "../../src/run/run.ts";
import { type MadeSecret, secretOf } from "../../src/tokens/secret.ts";
import { makeTokenStore } from "../../src/tokens/tokens.ts";
import { accessFor, acme, birch, idOf, model } from "../find/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";
import { breakable } from "../support/line.ts";

const key = new Uint8Array(32).fill(1);
const otherKey = new Uint8Array(32).fill(2);
const [ana, ben, token, benToken] = [idOf(1), idOf(2), idOf(21), idOf(22)];
const [past, future] = ["2020-01-01T00:00:00Z", "2090-01-01T00:00:00Z"];
const time = (text: string | undefined) => (text === undefined ? null : stored("datetime", text));

/** The same number gives the same secret. */
const secretFor = (number: number, workspaceId = acme, by = key): MadeSecret =>
  secretOf({ id: Buffer.alloc(16, number), workspaceId, random: Buffer.alloc(32, number) }, by);
const known = (one: string, member: string, scope: "everything" | "read" = "everything", workspaceId = acme) => ({
  ...{ kind: "token", asker: { kind: "token", token: one, member, scope }, workspaceId },
});

interface Given {
  readonly member?: string;
  readonly state?: string;
  readonly id?: string;
  readonly scope?: string;
  readonly endsAt?: string;
  readonly stoppedAt?: string;
  readonly secrets: readonly { readonly made: MadeSecret; readonly endsAt?: string }[];
}

/** As the actions for tokens will write them, which are not built yet. */
async function addToken({ build, run, workspaceId }: Session, given: Given): Promise<void> {
  const { member = ana, state = "active", id = token, scope = "everything", endsAt = future } = given;
  const [workspace_id, made_at] = [workspaceId, time(past)];
  await run(
    build.insertInto("sys_member").values({
      ...{ workspace_id, id: member, version: 1, edit_version: 1, kind: "person", user_id: null, state },
      ...{ created_at: made_at, updated_at: made_at },
    }),
  );
  await run(
    build.insertInto("sys_token").values({
      ...{ workspace_id, id, version: 1, member_id: member, name: "shop", scope, days: 90, made_at },
      ...{ ends_at: time(endsAt), stopped_at: time(given.stoppedAt), stopped_by: null },
    }),
  );
  for (const { made, endsAt: end } of given.secrets) {
    await run(
      build.insertInto("sys_token_secret").values({
        ...{ workspace_id, id: made.id, token_id: id, hash: made.hash, first: made.start, made_at },
        ...{ ends_at: time(end), used_at: null },
      }),
    );
  }
}
const setState = ({ build, run, workspaceId }: Session, state: string) =>
  run(build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspaceId).where("id", "=", ana));

async function open(t: TestContext, ...tokens: readonly Given[]) {
  const { database, options, tables } = await databaseFor(t, model);
  for (const given of tokens) {
    await database.transaction(acme, (session) => addToken(session, given));
  }
  const places = makeRecordStore(database, { model, tables, access: accessFor({}), catalog: [] });
  return {
    ...{ database, options },
    whoAsks: makeTokenStore(database, key).whoAsks,
    principals: (asker: Asker) => places.at(acme, (at) => roleStore.principalsOf(at, asker)),
  };
}

const shop = secretFor(1);
const required = { code: "auth.required" };

test(`${engine}: RFC 39 rules 6 and 10: each step has its answer, and the first that fails counts`, async (t) => {
  const [ended, oneOld, unknown] = [secretFor(2), secretFor(3), secretFor(9)];
  const { whoAsks, options } = await open(
    t,
    { secrets: [{ made: shop }, { made: ended, endsAt: past }, { made: oneOld, endsAt: future }] },
    { member: ben, id: benToken, scope: "read", secrets: [{ made: secretFor(4) }] },
    { member: idOf(3), id: idOf(23), endsAt: past, secrets: [{ made: secretFor(5), endsAt: future }] },
    { member: idOf(4), id: idOf(24), stoppedAt: past, secrets: [{ made: secretFor(6) }] },
    { member: idOf(5), id: idOf(25), state: "suspended", secrets: [{ made: secretFor(7) }] },
    { member: idOf(6), id: idOf(26), state: "suspended", endsAt: past, secrets: [{ made: secretFor(8) }] },
  );
  // The same 16 bytes as the first one, and other random bytes.
  const id = Buffer.alloc(16, 1);
  const otherHash = secretOf({ id, workspaceId: acme, random: Buffer.alloc(32, 9) }, key);
  const suspended = secretOf({ id: Buffer.alloc(16, 7), workspaceId: acme, random: Buffer.alloc(32, 9) }, key);
  const table: readonly [text: string, answer: object][] = [
    [shop.text, known(token, ana)],
    [oneOld.text, known(token, ana)],
    [secretFor(4).text, known(benToken, ben, "read")],
    [unknown.text, required],
    [otherHash.text, required],
    [suspended.text, required],
    [secretFor(7).text, { code: "auth.principal_inactive" }],
    [secretFor(8).text, { code: "auth.principal_inactive" }],
    [ended.text, { code: "auth.token_ended" }],
    [secretFor(5).text, { code: "auth.token_ended" }],
    [secretFor(6).text, { code: "auth.token_ended" }],
  ];
  for (const [index, [text, answer]] of table.entries()) {
    assert.deepEqual(await whoAsks(text), answer, `line ${index}`);
  }

  // (S) Once the database is away, nobody can say more than that. What was found before counts no more.
  const line = await breakable(t, options);
  const far = makeTokenStore(line.database, key);
  assert.deepEqual(await far.whoAsks(shop.text), known(token, ana));
  line.cut();
  for (const [index, [text]] of table.entries()) {
    assert.deepEqual(await far.whoAsks(text), { code: "system.busy" }, `line ${index}`);
  }
});

test(`${engine}: (S) RFC 39 rules 2, 3 and 6: what is no secret of this app never reaches the database`, async (t) => {
  const { options } = await open(t, { secrets: [{ made: shop }] });
  const line = await breakable(t, options);
  line.cut();
  const { whoAsks } = makeTokenStore(line.database, key);
  // So here a text that needs a statement gets another answer.
  assert.deepEqual(await whoAsks(shop.text), { code: "system.busy" });
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const changed = (at: number, by: number) => {
    const value = alphabet.indexOf(shop.text[at] ?? "");
    return `${shop.text.slice(0, at)}${alphabet[value ^ by]}${shop.text.slice(at + 1)}`;
  };
  const wrong = [
    // One in the 16 bytes of the secret, the workspace, the random bytes and the seal.
    ...[changed(10, 1), changed(30, 1), changed(60, 1), changed(100, 1)],
    // The other three spellings of the last character.
    ...[changed(110, 1), changed(110, 2), changed(110, 3)],
    ...[secretFor(1, acme, otherKey).text, "", "fwt_", ` ${shop.text}`, `${shop.text}\n`],
  ];
  for (const [index, text] of wrong.entries()) {
    assert.deepEqual(await whoAsks(text), required, `text ${index}`);
  }
});

test(`${engine}: (S) RFC 39 rules 6, 7 and 9: a secret counts only in its own workspace`, async (t) => {
  const inBirch = secretFor(1, birch);
  const { database, whoAsks } = await open(t, { secrets: [{ made: shop }] });
  assert.equal(inBirch.id, shop.id);
  assert.deepEqual([await whoAsks(inBirch.text), await whoAsks(secretFor(1, idOf(99)).text)], [required, required]);
  // Also when a secret with the same 16 bytes stands there.
  const inBetween = secretOf({ id: Buffer.alloc(16, 1), workspaceId: birch, random: Buffer.alloc(32, 9) }, key);
  await database.transaction(birch, (session) => addToken(session, { member: ben, secrets: [{ made: inBetween }] }));
  assert.deepEqual(await whoAsks(inBirch.text), required);
  assert.deepEqual(await whoAsks(inBetween.text), known(token, ben, "everything", birch));
  assert.deepEqual(await whoAsks(shop.text), known(token, ana));
});

test(`${engine}: (S) RFC 39 rule 8: 50 requests at once with two tokens, and each is its own member`, async (t) => {
  const inBirch = secretFor(2, birch);
  const { database, whoAsks } = await open(t, { secrets: [{ made: shop }] });
  await database.transaction(birch, (session) =>
    addToken(session, { member: ben, id: benToken, scope: "read", secrets: [{ made: inBirch }] }),
  );
  const answers = [known(token, ana), known(benToken, ben, "read", birch)];
  const began = performance.now();
  const asked = await Promise.all(Array.from({ length: 50 }, (_, at) => whoAsks([shop, inBirch][at % 2]?.text ?? "")));
  assert.deepEqual(
    asked,
    Array.from({ length: 50 }, (_, at) => answers[at % 2]),
  );
  t.diagnostic(`50 at once over two connections: ${(performance.now() - began).toFixed(1)} ms`);
  const alone = performance.now();
  for (let count = 0; count < 100; count++) {
    await whoAsks(shop.text);
  }
  t.diagnostic(`one look-up: ${((performance.now() - alone) / 100).toFixed(2)} ms`);
});

test(`${engine}: (S) RFC 39 rules 8 and 20: a member who is suspended is refused at once, and known again when they are back`, async (t) => {
  const { database, whoAsks } = await open(t, { secrets: [{ made: shop }] });
  const answers: unknown[] = [await whoAsks(shop.text)];
  for (const state of ["suspended", "active", "removed"]) {
    await database.transaction(acme, (session) => setState(session, state));
    answers.push(await whoAsks(shop.text));
  }
  const inactive = { code: "auth.principal_inactive" };
  assert.deepEqual(answers, [known(token, ana), inactive, known(token, ana), inactive]);
});

test(`${engine}: RFC 39 rule 7: the clock of the database counts, and not that of the server`, async (t) => {
  const { whoAsks } = await open(
    t,
    { secrets: [{ made: shop }] },
    { member: ben, id: benToken, endsAt: past, secrets: [{ made: secretFor(2) }] },
  );
  for (const now of ["2010-01-01T00:00:00Z", "2095-01-01T00:00:00Z"]) {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
    assert.deepEqual(await whoAsks(shop.text), known(token, ana), now);
    assert.deepEqual(await whoAsks(secretFor(2).text), { code: "auth.token_ended" }, now);
    t.mock.timers.reset();
  }
});

test(`${engine}: (S) RFC 39 rule 10: a scope that nobody knows is a fault, and gives no asker`, async (t) => {
  const { whoAsks } = await open(t, { scope: "Everything", secrets: [{ made: shop }] });
  await assert.rejects(whoAsks(shop.text), /has a scope that this version does not know/);
});

test(`${engine}: (S) RFC 39 rule 11: a token has the roles that its member has now, until it is stopped`, async (t) => {
  const { database, principals } = await open(
    t,
    { endsAt: past, secrets: [] },
    { member: ben, id: benToken, secrets: [] },
  );
  const asker: Asker = { kind: "token", token, member: ana, scope: "read" };
  const has = (...roles: string[]) => [{ kind: "member", member: ana, roles }];
  // It has ended: a request that began before is finished.
  assert.deepEqual(await principals(asker), has());
  await database.transaction(acme, async ({ build, run, workspaceId }) => {
    const row = { workspace_id: workspaceId, member_id: ana, given_at: time(past) };
    await run(
      build.insertInto("sys_member_role").values([
        { ...row, role: "agent" },
        { ...row, role: "lead" },
      ]),
    );
  });
  assert.deepEqual(await principals(asker), has("agent", "lead"));
  await database.transaction(acme, ({ build, run, workspaceId }) =>
    run(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspaceId).where("role", "=", "lead")),
  );
  assert.deepEqual(await principals(asker), has("agent"));
  // The token of somebody else gives nothing.
  assert.deepEqual(await principals({ ...asker, token: benToken }), []);

  await database.transaction(acme, (session) => setState(session, "suspended"));
  assert.deepEqual(await principals(asker), []);
  await database.transaction(acme, async (session) => {
    await setState(session, "active");
    const { build, run, workspaceId } = session;
    const stop = build.updateTable("sys_token").set({ stopped_at: time(past) });
    await run(stop.where("workspace_id", "=", workspaceId).where("id", "=", token));
  });
  assert.deepEqual(await principals(asker), []);
});
