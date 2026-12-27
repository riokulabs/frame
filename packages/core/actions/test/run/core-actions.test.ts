// Who gets as far as giving a role or taking it away, and what they hear (RFC 38 rules 2, 12, 13 and 17). What `change`
// allows is not tested here: it is a function of the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActionRequest } from "@unpublished/actions";
import { allow, defineAction } from "@unpublished/contracts";
import type { ChangeRole, RoleChange, RoleChangeAnswer, Save } from "@unpublished/data";
import { type AppOptions, ana, appOf, codeOf, tom } from "../support/runner.ts";

const [there, hidden, gone] = ["a1", "a2", "a3"].map((end) => `0197f0c2-0000-7000-8000-0000000000${end}`) as [
  string,
  string,
  string,
];
const [give, take] = ["core.role.give", "core.role.take"] as const;
const input = { member: there, role: "agent" };
const changed = (is: boolean) => ({ ok: true, output: { changed: is }, hidden: false, repeated: false });
const answer = (code: string, message: string, more: object = {}) => ({ ok: false, code, message, ...more });
const personOnly = answer("access.person_only", "Only a person can do this, and has to ask for it in person.");
const denied = answer("access.denied", "You may not do this.");
const stepUp = answer("auth.step_up_required", "This needs a fresh proof of who you are.");

/** Ana may do both, and Tom neither. `known` are the roles that the app has now. */
function deskOf({ says = { ok: true, changed: true }, more, ...options }: DeskOptions = {}) {
  const calls: RoleChange[] = [];
  const saves = new Set<Save>();
  const change: ChangeRole = async (save, wanted) => {
    calls.push(wanted);
    saves.add(save);
    return typeof says === "function" ? says() : says;
  };
  const record = (id: string) => ({ collection: "core.member", id });
  const app = appOf({
    rights: [give, take],
    there: [record(there), record(hidden)],
    holds: ({ id }) => id === there,
    ...options,
    more: { roles: { change, isKnown: (role) => ["agent", "core.owner"].includes(role) }, ...more },
  });
  return { ...app, calls, saves };
}
interface DeskOptions extends AppOptions {
  readonly says?: RoleChangeAnswer | (() => RoleChangeAnswer);
}
type Desk = ReturnType<typeof deskOf>;

/** The answer of the real run. The dry one may differ only where it says that it is not built. */
async function asked(app: Desk, action: string, given: unknown, request: Partial<ActionRequest> = {}) {
  const real = await app.run(action, given, request);
  const all = { workspaceId: "A", asker: ana, cause: "request", action, input: given, ...request } as const;
  const dry = await app.runner.dryRun(all);
  if (codeOf(dry) !== "action.not_available" && !["data.not_found"].includes(String(codeOf(real)))) {
    assert.deepEqual(dry, real);
  }
  return real;
}
const nothingBegan = ({ calls, data }: Desk) => assert.deepEqual([calls, data.begun, data.saved], [[], 0, []]);

const member = "ana";
const kinds = {
  member: ana,
  token: { kind: "token", token: there, member, scope: "everything" },
  agent: { kind: "agent", agents: ["bot"], member },
  service: { kind: "service", service: "sync", token: there },
  system: { kind: "system", role: "writer" },
} as const;

test("RFC 38 rule 12: of four causes and five kinds, only a member who asks in person gets further", async () => {
  // Each of them has every right here, so only rule 12 is left to refuse.
  const principalsOf = async () => [{ kind: "member", member, roles: ["writer"] } as const];
  for (const [kind, asker] of Object.entries(kinds)) {
    for (const cause of ["request", "command", "job", "import"] as const) {
      const app = deskOf({ more: { principalsOf } });
      const isInPerson = kind === "member" && (cause === "request" || cause === "command");
      const about = `${kind}, ${cause}`;
      const wanted = isInPerson ? changed(true) : personOnly;
      assert.deepEqual(await asked(app, take, input, { asker, cause }), wanted, about);
      const given = isInPerson && cause === "request" ? stepUp : wanted;
      assert.deepEqual(await asked(app, give, input, { asker, cause }), given, about);
      // The proof is for a person, and helps nobody else who brings it.
      assert.deepEqual(await asked(app, give, input, { asker, cause, proven: true }), wanted, about);
      if (!isInPerson) {
        assert.deepEqual(await app.run(take, input, { asker, cause, key: "again" }), personOnly, about);
        nothingBegan(app);
      }
    }
  }
});

test("RFC 38 rule 13: giving needs a fresh proof, and taking needs none", async () => {
  const app = deskOf();
  assert.deepEqual(await asked(app, give, input), stepUp);
  assert.deepEqual(await asked(app, give, input, { proven: false }), stepUp);
  nothingBegan(app);
  assert.deepEqual(await asked(app, give, input, { proven: true }), changed(true));
  assert.deepEqual(await asked(app, take, input), changed(true));
  assert.deepEqual(await asked(app, give, input, { cause: "command" }), changed(true));
});

test("RFC 38: of two errors at once, the first of the list is the answer", async () => {
  const wrong = { member: gone, role: "public" };
  const notHeld = { says: { ok: false, code: "access.not_held" } } as const;
  const cases: readonly [action: string, given: object, request: Partial<ActionRequest>, code: string][] = [
    [give, wrong, { asker: { ...kinds.token, member: "tom" } }, "access.person_only"],
    [give, wrong, { asker: tom }, "access.denied"],
    [give, wrong, { asker: ana }, "auth.step_up_required"],
    [give, wrong, { asker: tom, proven: true }, "access.denied"],
    [give, wrong, { proven: true }, "input.invalid"],
    [give, wrong, { cause: "command" }, "input.invalid"],
    [give, { member: gone, role: "agent" }, { cause: "command" }, "data.not_found"],
    [take, wrong, {}, "data.not_found"],
  ];
  for (const [action, given, request, code] of cases) {
    const app = deskOf(notHeld);
    assert.equal(codeOf(await asked(app, action, given, request)), code);
    nothingBegan(app);
  }
});

test("RFC 38 rule 2: no role that the app does not have, `public` or that of a plugin is given, and any is taken", async () => {
  const app = deskOf();
  for (const role of ["public", "plugin:csat", "former", "Agent", "__proto__"]) {
    assert.deepEqual(
      await asked(app, give, { member: there, role }, { cause: "command" }),
      answer("input.invalid", "The input does not fit the action.", {
        fields: ["role"],
        faults: [{ field: "role", expected: "the name of a role of this app, or core.owner" }],
      }),
    );
  }
  nothingBegan(app);
  assert.deepEqual(await asked(app, take, { member: there, role: "former" }), changed(true));
  assert.deepEqual(await asked(app, give, { member: there, role: "core.owner" }, { cause: "command" }), changed(true));
});

test("a member who is not there is the same as a hidden one, and without the right nobody hears of either", async () => {
  // One of another workspace is not there either: `data` asks in this one alone.
  const app = deskOf();
  const cause = "command";
  const notFound = answer("data.not_found", "There is no such record, or you may not see it: member.", {
    fields: ["member"],
  });
  for (const action of [give, take]) {
    for (const id of [gone, hidden]) {
      assert.deepEqual(await asked(app, action, { member: id, role: "agent" }, { cause }), notFound);
    }
    for (const id of [there, gone, hidden]) {
      assert.deepEqual(await asked(app, action, { member: id, role: "agent" }, { cause, asker: tom }), denied);
    }
  }
  nothingBegan(app);
});

test("`change` is called once, in the transaction, with who asks and the names as they came in", async () => {
  const app = deskOf();
  assert.deepEqual(await app.run(give, input, { cause: "command" }), changed(true));
  assert.deepEqual(app.calls, [{ kind: "give", member: there, role: "agent", by: ana }]);
  assert.deepEqual(await app.run(take, input), changed(true));
  assert.deepEqual(app.calls.slice(1), [{ kind: "take", member: there, role: "agent", by: ana }]);
  assert.deepEqual([app.saves.size, app.data.begun], [2, 2]);
  assert.deepEqual(
    app.data.saved.map(({ head, part, workspaceId }) => [workspaceId, head.action, head.cause, part.name, part.by]),
    [
      ["A", give, "command", give, ana],
      ["A", take, "request", take, ana],
    ],
  );
  // After a collision, everything is asked again in the new transaction.
  const again = deskOf({ collisions: 1 });
  assert.deepEqual(await again.run(take, input), changed(true));
  assert.deepEqual([again.calls.length, again.saves.size, again.data.saved.length], [2, 2, 1]);
});

test("a right that ended before the transaction no longer counts, and `change` is not called", async () => {
  let times = 0;
  const principalsOf = async () => {
    times += 1;
    return [{ kind: "member", member, roles: times === 1 ? ["writer"] : [] } as const];
  };
  const app = deskOf({ more: { principalsOf } });
  assert.deepEqual(await app.run(take, input), denied);
  assert.deepEqual([app.calls, app.data.saved], [[], []]);
});

test("RFC 38 rules 14 to 16 and 21: a no of `change` saves nothing, and says what is missing and nothing more", async () => {
  const texts = {
    "access.own_roles": "You cannot give a role to yourself, or take one from yourself.",
    "access.not_held": "You can only hand out and take away what you have yourself.",
    "access.last_owner": "The last owner cannot lose this role.",
  } as const;
  for (const [code, message] of Object.entries(texts)) {
    const app = deskOf({ says: { ok: false, code: code as keyof typeof texts } });
    assert.deepEqual(await app.run(take, input), answer(code, message));
    assert.deepEqual([app.calls.length, app.data.saved], [1, []]);
  }
  const billing = { owner: "app", id: "fld_billing" };
  const missing = [
    { right: "note.update", fields: [billing], condition: "marked", role: "marked" },
    { right: "core.role.list", member: "marked" },
    { right: "note.read", history: true },
  ];
  const app = deskOf({ says: { ok: false, code: "access.not_held", missing, held: "marked" } as RoleChangeAnswer });
  assert.deepEqual(
    await app.run(take, input),
    answer("access.not_held", texts["access.not_held"], {
      missing: [
        { right: "note.update", fields: ["billing"] },
        { right: "core.role.list" },
        { right: "note.read", history: true },
      ],
    }),
  );
});

test("a fault in `change` gives a number and none of its text, and saves nothing", async () => {
  const fault = new Error("marked");
  const app = deskOf({
    says: () => {
      throw fault;
    },
  });
  const { request, ...failed } = (await app.run(take, input)) as { request?: string };
  assert.match(String(request), /^\d{12}$/u);
  assert.deepEqual(
    failed,
    answer("action.failed", "The action failed, and nothing was saved. Tell the operator the number."),
  );
  assert.deepEqual(
    [app.reports, app.data.saved],
    [[{ action: take, request, code: "action.failed", error: fault }], []],
  );
});

test("RFC 38 rule 17: what changes nothing is a success", async () => {
  const app = deskOf({ says: { ok: true, changed: false } });
  assert.deepEqual(await app.run(give, input, { cause: "command" }), changed(false));
  assert.deepEqual(await app.run(take, input), changed(false));
});

test("RFC 38 rule 11: no code of an action runs one of them with `ctx.run`", async () => {
  for (const name of [give, take]) {
    const press = defineAction("note.press", {
      ...{ summary: "Test", input: {}, output: {}, risk: "low" },
      run: async (ctx) => {
        await ctx.run(name as never, input as never);
        return {};
      },
    });
    const app = deskOf({ definitions: [press] });
    assert.equal(codeOf(await app.run("note.press", {}, { cause: "command" })), "action.undeclared");
    assert.deepEqual([app.calls, app.data.saved], [[], []]);
  }
});

test("the other actions of the framework stay closed, and without `roles` these two as well", async () => {
  const token = "core.token.create";
  const app = deskOf({ rights: [allow(token), give, take] });
  assert.equal(
    codeOf(await asked(app, token, { name: "shop", scope: "read" }, { cause: "command" })),
    "action.unknown",
  );
  const closed = appOf({ rights: [give, take] });
  assert.equal(codeOf(await closed.run(take, input)), "action.unknown");
});
