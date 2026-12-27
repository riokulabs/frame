// An action without a before hook asks everything in the transaction that saves it, and one with such a hook asks before that.
// Nobody notices which of the two it was: each request goes both ways, and the answers and all that is there afterwards are compared.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionRequest, CallerLeft } from "@unpublished/actions";
import { type ActionContext, defineAction, id, string, target } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { type AppOptions, ana, appOf, codeOf, tom } from "../support/runner.ts";

const [open, hidden, nobodys, odd, trashed] = [1, 2, 3, 4, 5].map(
  (index) => `0197f0c2-0000-7000-8000-00000000000${index}`,
) as [...[string, string, string, string, string]];
const noteOf = (note: string) => ({ collection: "note", id: note, title: "old", version: 3 });
const inputOf = { on: target("note"), title: string({ required: true }), from: id("note") };
const run = async (ctx: ActionContext, { title }: { readonly title: string }) => {
  await ctx.data.note.create({ title });
  return {};
};
const definitions = [
  defineAction("note.add", {
    summary: "Test",
    input: inputOf,
    output: {},
    risk: "low",
    writes: ["note"],
    run: run as never,
  }),
  defineAction("note.risky", {
    summary: "Test",
    input: inputOf,
    output: {},
    risk: "risky",
    writes: ["note"],
    run: run as never,
  }),
];
const options: AppOptions = {
  ...{ definitions, there: [open, hidden, odd].map(noteOf), trash: [noteOf(trashed)] },
  rights: ["note.update", "note.restore", "note.risky"],
  shows: (_, { id: note }) => note !== hidden,
  // The conditions of the right to the action do not hold for this target.
  refuseOn: (note) => (note === odd ? new RaisedDataError("access.denied", "You may not do this.") : undefined),
};
const names = [...definitions.map(({ name }) => name), "note.create", "note.update", "note.restore"];
const nothing = names.map(
  (on) => ({ owner: "app", hook: { id: `app.${on.replace(".", "-")}`, on, at: "before", run() {} } }) as const,
);

type Request = readonly [action: string, input: object, more?: Partial<ActionRequest>];
/** The answers of all requests, one after the other in one app, and what is there at the end. */
async function told(requests: readonly Request[], more: AppOptions["more"], others: AppOptions = {}) {
  const app = appOf({ ...options, ...others, more: { ...others.more, ...more } });
  const answers: object[] = [];
  for (const [action, input, request] of requests) {
    answers.push(await app.run(action, input, request));
  }
  const saved = app.data.saved.map(({ records }) => records.map(({ title }) => title));
  return { answers, saved, keys: [...app.data.answers.keys()], reports: app.reports.length };
}

const good = { on: open, title: "new" };
const token = { kind: "token", token: "t1", member: "ana", scope: "everything" } as const;
const weak = { ...token, scope: "read" } as const;
const key = "k1";
const cases: readonly (readonly [name: string, codes: readonly unknown[], ...requests: Request[]])[] = [
  ["no right", ["access.denied"], ["note.add", good, { asker: tom }]],
  ["a token for less", ["auth.missing_scope"], ["note.add", good, { asker: weak }]],
  ["a wrong input", ["input.invalid"], ["note.add", { on: open }]],
  ["a hidden record", ["data.not_found"], ["note.add", { ...good, from: hidden }]],
  ["one that nobody has", ["data.not_found"], ["note.add", { ...good, on: nobodys }]],
  ["another version", ["data.version_conflict"], ["note.update", { id: open, version: 2, title: "b" }]],
  ["a right that does not hold for the target", ["access.denied"], ["note.add", { ...good, on: odd }]],
  ["too risky", ["approval.not_available"], ["note.risky", good, { cause: "command" }]],
  ["one to restore that is not in the trash", ["data.not_found"], ["note.restore", { id: open }]],
  // Two at once: the first step that fails is the answer.
  ["no right, wrong input", ["access.denied"], ["note.add", {}, { asker: tom }]],
  ["no right, hidden record", ["access.denied"], ["note.add", { ...good, on: hidden }, { asker: tom }]],
  ["a token for less, wrong input", ["auth.missing_scope"], ["note.add", {}, { asker: weak }]],
  ["wrong input, hidden record", ["input.invalid"], ["note.add", { on: hidden }]],
  ["hidden record, too risky", ["data.not_found"], ["note.risky", { ...good, from: hidden }, { cause: "command" }]],
  ["hidden record, another version", ["data.not_found"], ["note.update", { id: hidden, version: 2, title: "b" }]],
  [
    "too risky, right does not hold",
    ["approval.not_available"],
    ["note.risky", { ...good, on: odd }, { cause: "command" }],
  ],
  ["hidden record, right does not hold", ["data.not_found"], ["note.add", { title: "b", on: odd, from: hidden }]],
  // With a key.
  [
    "a key for another input",
    [true, "request.key_reused"],
    ["note.add", good, { key }],
    ["note.add", { ...good, title: "b" }, { key }],
  ],
  [
    "a key again, and a hidden record",
    [true, "request.key_reused"],
    ["note.add", good, { key }],
    ["note.add", { ...good, from: hidden }, { key }],
  ],
  [
    "a key again, too risky",
    [true, true],
    ["note.risky", good, { key }],
    ["note.risky", good, { key, cause: "command" }],
  ],
  [
    "a key again without the right",
    [true, "access.denied"],
    ["note.add", good, { key }],
    ["note.add", good, { key, asker: tom }],
  ],
  [
    "a refusal leaves the key free",
    ["data.not_found", true],
    ["note.add", { ...good, from: hidden }, { key }],
    ["note.add", good, { key }],
  ],
  // And what goes through.
  [
    "a new record",
    [true, true],
    ["note.create", { title: "a" }],
    ["note.create", { title: "b" }, { asker: token, key }],
  ],
  ["a change", [true], ["note.update", { id: open, version: 3, title: "b" }]],
  ["one that comes back", [true], ["note.restore", { id: trashed }]],
];

test("(S) whoever asks hears the same both ways, also with two reasons at once, and the same is there afterwards", async () => {
  for (const [name, codes, ...requests] of cases) {
    for (const collisions of [0, 1]) {
      const [before, inside] = [
        await told(requests, { hooks: nothing }, { collisions }),
        await told(requests, {}, { collisions }),
      ];
      const heard = inside.answers.map((answer) => ("ok" in answer && answer.ok === true ? true : codeOf(answer)));
      assert.deepEqual(heard, codes, name);
      // A new record has an ID that is made by chance.
      const plain = ({ answers, ...others }: typeof inside) =>
        JSON.stringify({ ...others, answers }).replaceAll(/"id":"[0-9a-f-]{36}"/gu, '"id":"new"');
      assert.equal(plain(inside), plain(before), name);
    }
  }
});

test("(S) what the first try found counts for nothing in the second one", async () => {
  /** Ends something as soon as the first try has got as far as its end. */
  const endingWith = (change: (state: { roles: string[]; isHidden: boolean }) => void) => {
    const state = { roles: ["writer"], isHidden: false };
    let runs = 0;
    const app = appOf({
      ...{ ...options, collisions: 1, shows: () => !state.isHidden },
      definitions: [
        defineAction("note.add", {
          ...{ summary: "Test", input: inputOf, output: {}, risk: "low", writes: ["note"] },
          run: (async () => {
            runs += 1;
            change(state);
            return {};
          }) as never,
        }),
      ],
      rights: [],
      more: { principalsOf: async () => [{ kind: "member", member: "ana", roles: state.roles }] },
    });
    return { app, runs: () => runs };
  };
  const role = endingWith((state) => {
    state.roles = [];
  });
  assert.equal(codeOf(await role.app.run("note.add", good, { key })), "access.denied");
  const record = endingWith((state) => {
    state.isHidden = true;
  });
  assert.equal(codeOf(await record.app.run("note.add", good, { key })), "data.not_found");
  for (const { app, runs } of [role, record]) {
    assert.deepEqual([runs(), app.data.saved, app.data.answers.size], [1, [], 0]);
  }
});

test("(S) a right that ends while somebody waits for the key counts no more", async () => {
  let roles = ["writer"];
  const { data } = appOf(options);
  const attempt: typeof data.attempt = (workspace, work, signal) =>
    data.attempt(
      workspace,
      (one) =>
        work({
          ...one,
          claimKey: async (...of) => {
            roles = [];
            return one.claimKey(...of);
          },
        }),
      signal,
    );
  const principalsOf = async () => [{ kind: "member", member: "ana", roles } as const];
  const app = appOf({ ...options, more: { data: { ...data, attempt }, principalsOf } });
  assert.equal(codeOf(await app.run("note.add", good, { key })), "access.denied");
  assert.deepEqual([data.saved, data.answers.size], [[], 0]);
});

test("the input is checked once, and the function for the risk runs once, however often there is a collision", async () => {
  let risks = 0;
  const app = appOf({
    ...{ collisions: 2, there: options.there ?? [] },
    definitions: [
      defineAction("note.add", {
        ...{ summary: "Test", input: inputOf, output: {}, writes: ["note"], run: run as never },
        risk: () => {
          risks += 1;
          return "low";
        },
      }),
    ],
  });
  assert.equal((await app.run("note.add", good)).ok, true);
  assert.deepEqual([risks, app.data.saved.length], [1, 1]);
});

test("whoever leaves in the first try before anything is locked saves nothing, and later the action goes on without them", async () => {
  const reason = new Error("The caller left.");
  for (const [goneAt, isSaved] of [
    [2, false],
    [3, true],
  ] as const) {
    const { unchecked, data } = appOf({ ...options, collisions: 1 });
    let asked = 0;
    const end = async () => {
      asked += 1;
      if (asked >= goneAt) {
        throw new CallerLeft("gone", { cause: reason });
      }
    };
    const before = { ...data, principals: async () => assert.fail(), end };
    const request = { workspaceId: "A", asker: ana, cause: "request", action: "note.add", input: good, key } as const;
    const answer = unchecked.runAction(request, before);
    if (isSaved) {
      assert.equal((await answer).ok, true);
    } else {
      await assert.rejects(answer, (error) => error === reason);
    }
    assert.deepEqual([data.saved.length, data.answers.size], isSaved ? [1, 1] : [0, 0]);
  }
});

test("where the database takes no changes, everybody hears what they would have heard before the transaction", async () => {
  const { data } = appOf(options);
  const readOnly = Object.assign(new Error("read only"), { code: "database.unavailable", takesNoChanges: true });
  const attempt = async () => Promise.reject(readOnly);
  const more = { data: { ...data, attempt } };
  const requests: readonly Request[] = [
    ["note.add", good],
    ["note.add", good, { asker: tom }],
    ["note.add", { ...good, from: hidden }],
    ["note.add", good, { key }],
  ];
  data.answers.set(key, { inputHash: "of something else", answer: {} });
  const heard = [];
  for (const [action, input, request] of requests) {
    const app = appOf({ ...options, more });
    heard.push([codeOf(await app.run(action, input, request)), app.reports.length]);
  }
  assert.deepEqual(heard, [
    ["workspace.unavailable", 1],
    ["access.denied", 0],
    ["data.not_found", 0],
    ["request.key_reused", 0],
  ]);
});
