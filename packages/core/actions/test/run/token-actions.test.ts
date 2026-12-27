// Who gets as far as making, replacing or stopping a token, and what a token may do (RFC 39 rules 13, 16, 17, 20, 21 and
// 27 to 29). What the store allows is not tested here: it is a function of the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionRequest, TokenActions } from "@unpublished/actions";
import { defineAction } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { type AppOptions, ana, appOf, codeOf, tom } from "../support/runner.ts";

const [create, replace, stop] = ["core.token.create", "core.token.replace", "core.token.stop"] as const;
const id = "0197f0c2-0000-7000-8000-0000000000f1";
const [endsAt, oldEndsAt] = ["2027-03-23T09:00:00.000Z", "2026-12-30T09:00:00.000Z"];
const made = { id, version: 1, secret: "fwt_marked", endsAt };
const replaced = { ...made, version: 2, scope: "read", oldEndsAt } as const;
const good = {
  [create]: { name: "shop", scope: "read" },
  [replace]: { token: id, version: 1 },
  [stop]: { token: id },
} as const;
const outputs = { [create]: { ...made, scope: "read" }, [replace]: replaced, [stop]: {} } as const;
const all = [create, replace, stop];
const success = (output: object) => ({ ok: true, output, hidden: false, repeated: false });
const answer = (code: string, message: string, more: object = {}) => ({ ok: false, code, message, ...more });
const denied = answer("access.denied", "You may not do this.");
const stepUp = answer("auth.step_up_required", "This needs a fresh proof of who you are.");
const personOnly = answer("access.person_only", "Only a person can do this, and has to ask for it in person.");
const missingScope = answer("auth.missing_scope", "This token may only read.");

const press = defineAction("note.press", {
  ...{ summary: "Test", input: {}, output: {}, risk: "low" },
  run: async () => ({}),
});

/** Ana may make tokens, and Tom has a role without any right to them. */
function deskOf({ fault, more, ...options }: AppOptions & { readonly fault?: Error } = {}) {
  const calls: unknown[][] = [];
  const saves = new Set<unknown>();
  const note = (name: string, save: object, ...given: unknown[]) => {
    calls.push([name, ...given]);
    saves.add(save);
    if (fault !== undefined) {
      throw fault;
    }
  };
  const tokens: TokenActions = {
    create: async (...given) => {
      note("create", ...given);
      return made;
    },
    replace: async (...given) => {
      note("replace", ...given);
      return replaced;
    },
    stop: async (...given) => note("stop", ...given),
  };
  const app = appOf({
    ...{ rights: [create], definitions: [press], roles: { "A ana": ["writer"], "A tom": ["later"] } },
    ...options,
    more: { tokens, ...more },
  });
  return { ...app, calls, saves };
}
type Desk = ReturnType<typeof deskOf>;

/** The answer of the real run. The dry one may differ only where it says that it is not built. */
async function asked(app: Desk, action: string, input: unknown, request: Partial<ActionRequest> = {}) {
  const real = await app.run(action, input, request);
  const every = { workspaceId: "A", asker: ana, cause: "request", action, input, ...request } as const;
  const dry = await app.runner.dryRun(every);
  if (codeOf(dry) !== "action.not_available") {
    assert.deepEqual(dry, real);
  }
  return real;
}
const nothingBegan = ({ calls, data }: Desk) => assert.deepEqual([calls, data.begun, data.saved], [[], 0, []]);

const tokenOf = (scope: "everything" | "read", member = "ana") =>
  ({ kind: "token", token: id, member, scope }) as const;
const others = {
  "token for everything": tokenOf("everything"),
  // Rule 28 stands before rule 27: more scope would not help.
  "token that reads": tokenOf("read"),
  agent: { kind: "agent", agents: ["bot"], member: "ana" },
  service: { kind: "service", service: "sync", token: id },
  system: { kind: "system", role: "writer" },
} as const;
const everyRight = async () => [{ kind: "member", member: "ana", roles: ["writer"] } as const];

test("(S) RFC 39 rule 28: only a member who asks in person makes, replaces or stops a token", async () => {
  for (const action of all) {
    const app = deskOf({ more: { principalsOf: everyRight } });
    for (const [kind, asker] of Object.entries(others)) {
      for (const cause of ["request", "command"] as const) {
        assert.deepEqual(await asked(app, action, good[action], { asker, cause }), personOnly, `${action}, ${kind}`);
      }
    }
    // The member themself, but not in person.
    for (const cause of ["job", "import"] as const) {
      assert.deepEqual(await asked(app, action, good[action], { cause }), personOnly, `${action}, ${cause}`);
    }
    nothingBegan(app);
    assert.deepEqual(await asked(app, action, good[action], { cause: "command" }), success(outputs[action]), action);
    assert.equal(app.calls.length, 1);
  }
});

test("(S) RFC 39 rule 29: making needs its right, and only making and replacing need a fresh proof", async () => {
  const app = deskOf();
  // Without the right, nobody hears of the proof.
  for (const cause of ["request", "command"] as const) {
    assert.deepEqual(await asked(app, create, good[create], { asker: tom, cause }), denied);
  }
  assert.deepEqual(await asked(app, create, good[create]), stepUp);
  assert.deepEqual(await asked(app, replace, good[replace], { asker: tom }), stepUp);
  nothingBegan(app);
  assert.deepEqual(await asked(app, stop, good[stop], { asker: tom }), success({}));
  assert.deepEqual(await asked(app, replace, good[replace], { asker: tom, cause: "command" }), success(replaced));
  assert.deepEqual(
    app.calls.map(([name, by]) => [name, by]),
    [
      ["stop", tom],
      ["replace", tom],
    ],
  );
});

test("(S) somebody who is no active member replaces and stops nothing, also if they stop to be one meanwhile", async () => {
  const gone = deskOf({ more: { principalsOf: async () => [] } });
  let times = 0;
  const later = deskOf({
    more: {
      principalsOf: async () => {
        times += 1;
        return times % 2 === 1 ? everyRight() : [];
      },
    },
  });
  for (const action of all) {
    assert.deepEqual(await asked(gone, action, good[action], { cause: "command" }), denied, action);
    assert.deepEqual(await later.run(action, good[action], { cause: "command" }), denied, action);
  }
  nothingBegan(gone);
  assert.deepEqual([later.calls, later.data.saved], [[], []]);
});

test("RFC 39: of two errors at once, the first of the list is the answer", async () => {
  const wrong = { [create]: { name: "" }, [replace]: { token: "no" }, [stop]: {} } as const;
  const cases: readonly [action: keyof typeof good, input: object, request: Partial<ActionRequest>, code: string][] = [
    [create, wrong[create], { asker: tokenOf("read", "tom") }, "access.person_only"],
    [create, wrong[create], { asker: tom }, "access.denied"],
    [create, wrong[create], {}, "auth.step_up_required"],
    [create, wrong[create], { asker: tokenOf("everything"), proven: true }, "access.person_only"],
    [create, wrong[create], { proven: true }, "input.invalid"],
    [create, wrong[create], { cause: "command" }, "input.invalid"],
    [replace, wrong[replace], {}, "auth.step_up_required"],
    [replace, wrong[replace], { proven: true }, "input.invalid"],
    [replace, wrong[replace], { cause: "command" }, "input.invalid"],
    [replace, { token: id }, { cause: "command" }, "data.version_required"],
    [stop, wrong[stop], {}, "input.invalid"],
  ];
  const app = deskOf();
  for (const [action, input, request, code] of cases) {
    assert.equal(codeOf(await asked(app, action, input, request)), code, `${action}: ${code}`);
  }
  // And for any other action: the scope before the right.
  assert.deepEqual(await asked(app, "note.press", { wrong: 1 }, { asker: tokenOf("read", "tom") }), missingScope);
  assert.deepEqual(await asked(app, "note.press", { wrong: 1 }, { asker: tokenOf("everything", "tom") }), denied);
  nothingBegan(app);
});

test("(S) RFC 39 rule 27: a token that may only read runs no action, and one for everything does what its member may", async () => {
  const app = deskOf();
  const [reads, does] = [{ asker: tokenOf("read") }, { asker: tokenOf("everything") }];
  for (const [action, input] of [
    ["note.press", {}],
    ["note.create", { title: "Hi" }],
  ] as const) {
    for (const cause of ["request", "command", "job", "import"] as const) {
      assert.deepEqual(await asked(app, action, input, { ...reads, cause }), missingScope, `${action}, ${cause}`);
    }
  }
  assert.equal(codeOf(await app.run("nothing.there", {}, reads)), "action.unknown");
  nothingBegan(app);
  assert.deepEqual(await app.run("note.press", {}, does), success({}));
  assert.deepEqual(await app.run("note.press", {}, { asker: tokenOf("everything", "tom") }), denied);
});

test("(S) RFC 39 rule 11: a token without a scope is a mistake of whoever asks here, and never one that may do all", async () => {
  const app = deskOf();
  const { scope: _, ...without } = tokenOf("read");
  for (const asker of [without, { ...without, scope: undefined }, { ...without, scope: "all" }]) {
    const request = { workspaceId: "A", asker, cause: "request", action: "note.press", input: {} } as never;
    await assert.rejects(app.unchecked.runAction(request), { name: "TypeError", message: /scope/u });
    await assert.rejects(app.unchecked.dryRun(request), { name: "TypeError", message: /scope/u });
  }
  nothingBegan(app);
});

test("RFC 39 rules 13, 16, 17 and 20: the store gets who asks, as the history does, and the checked input", async () => {
  const app = deskOf();
  const cause = "command";
  assert.deepEqual(await app.run(create, good[create], { cause }), success(outputs[create]));
  assert.deepEqual(await app.run(replace, good[replace], { cause }), success(replaced));
  await app.run(replace, { token: id, version: 7, oldDays: 0 }, { cause });
  assert.deepEqual(await app.run(stop, good[stop], { cause }), success({}));
  assert.deepEqual(app.calls, [
    ["create", ana, { name: "shop", scope: "read", days: 90 }],
    ["replace", ana, { token: id, version: 1, oldDays: 7 }],
    ["replace", ana, { token: id, version: 7, oldDays: 0 }],
    ["stop", ana, id],
  ]);
  assert.equal(app.saves.size, 4);
  assert.deepEqual(
    app.data.saved.map(({ head, part }) => [head.action, head.member, part.name, part.by]),
    [create, replace, replace, stop].map((name) => [name, ana.member, name, ana]),
  );
  // Only the version of the token counts, and a token has no other one.
  const edit = await app.run(replace, { token: id, expectedEditVersion: 1 }, { cause });
  assert.equal(codeOf(edit), "data.version_required");
  assert.equal(app.calls.length, 4);
});

test("RFC 39 rule 16: the old secret goes on for 0 to 7 whole days", async () => {
  const app = deskOf();
  for (const oldDays of [-1, 8, 1.5, "7", null]) {
    const given = await asked(app, replace, { ...good[replace], oldDays }, { cause: "command" });
    assert.deepEqual([codeOf(given), "fields" in given && given.fields], ["input.invalid", ["oldDays"]]);
  }
  nothingBegan(app);
});

test("a no of the store saves nothing, and is said as it is. A fault gives a number and none of its text", async () => {
  const text = "You have 50 tokens already.";
  const noes = [
    [create, new RaisedDataError("access.too_many_tokens", text), answer("access.too_many_tokens", text)],
    [
      replace,
      new RaisedDataError("auth.token_ended", "It ended.", ["token"]),
      answer("auth.token_ended", "It ended.", { fields: ["token"] }),
    ],
    [stop, new RaisedDataError("data.not_found", "No such token."), answer("data.not_found", "No such token.")],
  ] as const;
  for (const [action, fault, wanted] of noes) {
    const app = deskOf({ fault });
    assert.deepEqual(await app.run(action, good[action], { cause: "command" }), wanted);
    assert.deepEqual([app.calls.length, app.data.saved, app.reports], [1, [], []]);
  }
  const broken = deskOf({ fault: new Error("fwt_marked") });
  const failed = await broken.run(create, good[create], { cause: "command" });
  assert.equal(codeOf(failed), "action.failed");
  assert.ok(!JSON.stringify(failed).includes("marked"));
  assert.deepEqual([broken.data.saved, broken.reports.length], [[], 1]);
});

test("(S) RFC 38 rule 11: no code of an action runs one of them with `ctx.run`", async () => {
  for (const name of all) {
    const calling = defineAction("note.call", {
      ...{ summary: "Test", input: {}, output: {}, risk: "low" },
      run: async (ctx) => {
        await ctx.run(name as never, good[name] as never);
        return {};
      },
    });
    const app = deskOf({ definitions: [calling] });
    assert.equal(codeOf(await app.run("note.call", {}, { cause: "command" })), "action.undeclared");
    assert.deepEqual([app.calls, app.data.saved], [[], []]);
  }
});

test("each of the three stays closed until there is a store for it", async () => {
  const cause = "command";
  const { tokens: _, ...none } = { tokens: undefined };
  const closed = appOf({ rights: [create], more: none });
  const onlyCreate = deskOf({ more: { tokens: { create: async () => made } } });
  for (const action of all) {
    assert.equal(codeOf(await closed.run(action, good[action], { cause })), "action.unknown");
    const wanted = action === create ? success(outputs[create]) : "action.unknown";
    assert.deepEqual(codeOf(await onlyCreate.run(action, good[action], { cause })), wanted);
  }
});
