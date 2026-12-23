// The check of all hooks at the start, and the order in which they run (RFC 23 rules 16 to 18 and 52).
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import type { Field } from "@unpublished/schema";
import { orderHooks } from "../../src/run/hook-order.ts";
import type { GivenHook } from "../../src/run/read-hook.ts";
import { model, modelOf, ticket } from "../fixtures/helpdesk-model.ts";
import { counts, least, trapped } from "../support/good-catalog.ts";

const made = makeCatalog(model, [{ owner: "app", definitions: [{ ...least, name: "ticket.reply" }] }]);
assert.ok(made.ok);
const { actions } = made;
const run = async () => {};
const order = (hooks: readonly GivenHook[], plugins = ["csat", "legal", "mail"]) =>
  orderHooks({ model, actions, plugins, hooks });

/** A hook with its owner, as its ID says. */
const hook = (id: string, more: object = {}): GivenHook => ({
  owner: id.slice(0, id.indexOf(".")),
  hook: { id, on: "ticket.reply", at: "before", run, ...more },
});
function idsOf(hooks: readonly GivenHook[], at: "before" | "inside" | "change" = "before", on = "ticket.reply") {
  const outcome = order(hooks);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.hooks.of(at, on).map(({ id }) => id);
}
function problemsOf(...hooks: GivenHook[]) {
  const outcome = order(hooks);
  return outcome.ok ? [] : outcome.problems;
}
const placesOf = (...hooks: GivenHook[]) =>
  problemsOf(...hooks).map(({ code, where }) => {
    assert.equal(code, "action.invalid_hook");
    return where.join(" + ");
  });

test("RFC 23 rule 18: the next hook is the first by ID among those that wait for no other", () => {
  assert.deepEqual(idsOf([hook("mail.a"), hook("app.b"), hook("app.a"), hook("app.b-1")]), [
    ...["app.a", "app.b", "app.b-1", "mail.a"],
  ]);
  // `mail.z` is free only after `app.b`, and then comes ahead of `mail.zz`.
  const chain = [
    ...[hook("mail.zz"), hook("mail.z", { after: ["app.b"] }), hook("app.b", { after: ["csat.c"] })],
    ...[hook("csat.c"), hook("legal.y", { before: ["csat.c"] })],
  ];
  assert.deepEqual(idsOf(chain), ["legal.y", "csat.c", "app.b", "mail.z", "mail.zz"]);
});

test("RFC 23 rule 17: a neighbor that nobody has is no mistake, and one at another place changes nothing", () => {
  const hooks = [
    hook("app.a", { after: ["gone.x", "app.c", "app.d"], before: ["gone.y"] }),
    hook("app.b"),
    hook("app.c", { at: "inside", before: ["app.a"], after: ["app.a"] }),
    hook("app.d", { on: "ticket.close" }),
  ];
  assert.deepEqual(idsOf(hooks), ["app.a", "app.b"]);
  assert.deepEqual(idsOf(hooks, "inside"), ["app.c"]);
  assert.deepEqual(idsOf(hooks, "before", "ticket.close"), ["app.d"]);
  assert.deepEqual(idsOf(hooks, "change", "ticket.status"), []);
});

/** The same numbers in each run (mulberry32). */
function numbersFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

test("RFC 23 rule 18: 150 generated sets of hooks, each in several orders of the plugins, run in one order", () => {
  const below = numbersFrom(485);
  const seen = { ordered: 0, circles: 0 };
  const messagesOf = (one: ReturnType<typeof order>) => one.ok || one.problems.map(({ message }) => message).sort();
  for (let round = 0; round < 150; round += 1) {
    const names = ["app", "csat", "legal", "mail"].flatMap((key) => [`${key}.a`, `${key}.b`]);
    const wishes = new Map(names.map((name) => [name, { before: [] as string[], after: [] as string[] }]));
    for (let count = below(8); count > 0; count -= 1) {
      const side = below(2) === 0 ? "before" : "after";
      wishes.get(names[below(8)] ?? "")?.[side].push(names[below(8)] ?? "");
    }
    const hooks = [...wishes].map(([name, wish]) => hook(name, wish));
    const first = order(hooks);
    for (let again = 0; again < 3; again += 1) {
      const mixed = hooks.map((entry) => ({ entry, place: below(1000) })).sort((a, b) => a.place - b.place);
      const second = order(mixed.map(({ entry }) => entry));
      if (first.ok && second.ok) {
        assert.deepEqual(second.hooks.of("before", "ticket.reply"), first.hooks.of("before", "ticket.reply"));
      } else {
        assert.deepEqual(messagesOf(second), messagesOf(first));
      }
    }
    if (!first.ok) {
      seen.circles += 1;
      continue;
    }
    seen.ordered += 1;
    const ids = first.hooks.of("before", "ticket.reply").map(({ id }) => id);
    assert.deepEqual(ids.toSorted(), names);
    for (const [name, { before, after }] of wishes) {
      assert.ok(before.every((other) => ids.indexOf(name) < ids.indexOf(other)));
      assert.ok(after.every((other) => ids.indexOf(name) > ids.indexOf(other)));
    }
  }
  assert.ok(seen.ordered > 20 && seen.circles > 20, JSON.stringify(seen));
});

test("RFC 23 rule 18: each circle is one problem that names it, and not the hooks that only wait for it", () => {
  const hooks = [
    hook("mail.c", { before: ["app.a"] }),
    hook("app.a", { before: ["csat.b"] }),
    hook("csat.b", { before: ["mail.c"] }),
    hook("app.0", { after: ["csat.b"] }),
    hook("legal.self", { after: ["legal.self"] }),
    hook("app.free"),
  ];
  assert.deepEqual(problemsOf(...hooks), [
    {
      code: "action.invalid_hook",
      message: "These hooks wait for each other, before ticket.reply: app.a, mail.c, csat.b, app.a.",
      where: ["app: app.a", "mail: mail.c", "csat: csat.b"],
      fix: 'take one of these IDs out of "before" or "after".',
    },
    {
      code: "action.invalid_hook",
      message: "These hooks wait for each other, before ticket.reply: legal.self, legal.self.",
      where: ["legal: legal.self"],
      fix: 'take one of these IDs out of "before" or "after".',
    },
  ]);
});

test("RFC 23 rules 16 and 17: each wrong form is refused at its place, and no getter runs", () => {
  const wrong: [change: object, ...places: string[]][] = [
    [{ on: 5 }, "on"],
    [{ at: "after" }, "at"],
    [{ run: undefined }, "run"],
    [{ before: "app.b" }, "before"],
    [{ after: ["app.b", "b", 5] }, "after[1]", "after[2]"],
    [{ optional: "yes" }, "optional"],
    [{ at: "inside", optional: true }, "optional"],
    [{ colour: "red" }, "colour"],
    // Nothing rounds in a hook yet, so nobody may believe that it does.
    [{ on: "ticket.status", at: "change", rounds: {} }, "rounds"],
    [trapped({}, "on"), "on"],
    // Rule 52, and rule 3 for the role.
    [{ writes: ["ticket"] }, "writes"],
    [{ at: "inside", writes: [], calls: [], emits: [] }, "writes", "calls", "emits"],
    [{ runsAs: "watcher" }, "runsAs"],
    [{ at: "inside", runsAs: "watcher" }, "runsAs"],
    [{ on: "ticket.status", at: "change", runsAs: "csat.system" }, "runsAs"],
    [{ on: "ticket.status", at: "change", writes: "ticket" }, "writes"],
    [{ on: "ticket.status", at: "change", writes: ["nobody"], calls: ["ticket.repyl"] }, "writes[0]", "calls[0]"],
  ];
  for (const [change, ...places] of wrong) {
    const { owner, hook: good } = hook("app.a");
    const changed = Object.defineProperties({ ...(good as object) }, Object.getOwnPropertyDescriptors(change));
    assert.deepEqual(
      placesOf({ owner, hook: changed }),
      places.map((place) => `app: app.a: ${place}`),
    );
  }
  const change = { on: "ticket.status", at: "change" };
  assert.deepEqual(placesOf(hook("csat.a", { ...change, runsAs: "watcher" })), ["csat: csat.a: runsAs"]);
  // Also an action that an author wrote is among those that could be meant.
  const [problem] = problemsOf(hook("app.a", { ...change, calls: ["ticket.repyl"] }));
  assert.match(problem?.fix ?? "", /^write one of these: .*\bticket\.reply\b/);
  for (const nothing of [null, 5, [], () => {}]) {
    assert.deepEqual(placesOf({ owner: "app", hook: nothing }), ["app: hooks[0]"]);
  }
  assert.equal(counts.reads, 0);
});

test("RFC 23 rule 16: an ID is the key of its owner, a dot and a word", () => {
  for (const id of ["app.a", "app.9-x", "app.-"]) {
    assert.deepEqual(idsOf([hook(id)]), [id]);
  }
  for (const id of ["app", "app.", ".a", "app.A", "app.a.b", "app.a_b", "app.a\n", "csat.a", 5, undefined]) {
    assert.deepEqual(placesOf({ owner: "app", hook: { ...(hook("app.a").hook as object), id } }), [
      "app: hooks[0]: id",
    ]);
  }
});

test("RFC 23 rule 17: an ID that stands twice is one problem that names both places", () => {
  const twice = [
    { ...hook("app.a"), place: "hooks/a.ts" },
    { ...hook("app.a", { on: "ticket.close" }), place: "hooks/b.ts" },
  ];
  assert.deepEqual(problemsOf(...twice), [
    {
      code: "action.invalid_hook",
      message: "id is app.a, and more than one hook has it.",
      where: ["hooks/a.ts: app.a: id", "hooks/b.ts: app.a: id"],
      fix: "give each hook an ID of its own.",
    },
  ]);
});

test("RFC 23 rule 17: `on` names an action or a field that the app has", () => {
  const change = (on: string) => hook("app.a", { on, at: "change" });
  const good = [
    ...[hook("app.a", { on: "csat.survey.create" }), hook("app.a", { on: "ticket.close", at: "inside" })],
    hook("csat.a", { at: "inside", writes: ["csat.survey"], calls: ["csat.survey.create"], emits: ["csat.survey.go"] }),
    ...["ticket.status", "ticket.number", "csat.survey.score"].map(change),
  ];
  assert.deepEqual(
    good.flatMap((one) => placesOf(one)),
    [],
  );
  const wrong = [
    ...["ticket.repyl", "ticket", "", "nobody.create", "ticket.status", "csat.survey.sned", "core.membr.create"].map(
      (on) => hook("app.a", { on }),
    ),
    // `colour` stands for a field that was removed. A member has no fields of the app.
    ...[
      "ticket.colour",
      "ticket",
      "ticket.reply",
      "csat.survey.colour",
      "core.member.name",
      "sys.x.y",
      "app.x.y",
      "ticket.csta.skip",
    ].map(change),
  ];
  for (const one of wrong) {
    assert.deepEqual(placesOf(one), ["app: app.a: on"], JSON.stringify(one.hook));
  }
  assert.deepEqual(problemsOf(hook("app.a", { on: "plan.widthdraw" })), [
    {
      code: "action.invalid_hook",
      message: "on is plan.widthdraw, and the app has no such action.",
      where: ["app: app.a: on"],
      fix: "write one of these: plan.create, plan.delete, plan.restore, plan.update, plan.withdraw.",
    },
  ]);
});

test("RFC 23 rule 17: a field that a plugin adds to a collection of others is named as in the model", () => {
  const skip: Field = { owner: "csat", id: "fld_skip", name: "csat_skip", type: "boolean", required: false };
  const withSkip = modelOf(model.collections.map((one) => (one === ticket ? { ...one, fields: [skip] } : one)));
  const isThere = (on: string) =>
    orderHooks({ model: withSkip, actions, plugins: ["csat"], hooks: [hook("app.a", { on, at: "change" })] }).ok;
  assert.deepEqual(["ticket.csat_skip", "ticket.csat.skip", "ticket.skip"].map(isThere), [true, false, false]);
});

test("RFC 23 rule 17: a hook on something of a plugin that is not enabled rests, and is named", () => {
  const hooks = [
    hook("app.b", { on: "billing.invoice.send" }),
    // What it writes is not there either.
    hook("app.a", { on: "billing.invoice.total", at: "change", writes: ["billing.invoice"] }),
    hook("app.c", { on: "legal.hold.create" }),
  ];
  const without = order(hooks, ["csat"]);
  assert.ok(without.ok);
  assert.deepEqual(without.hooks.resting, [
    { id: "app.a", on: "billing.invoice.total" },
    { id: "app.b", on: "billing.invoice.send" },
    { id: "app.c", on: "legal.hold.create" },
  ]);
  assert.deepEqual(without.hooks.of("before", "billing.invoice.send"), []);
  // An enabled plugin that has no such action is a mistake.
  assert.deepEqual(placesOf(...hooks), ["app: app.c: on"]);
  // A hook that rests still has to be right.
  assert.deepEqual(placesOf(hook("app.a", { on: "billing.invoice.send", colour: "red" })), ["app: app.a: colour"]);
});

test("RFC 23 rule 17: one run gives every problem, by owner and then by place in its list", () => {
  const hooks = [
    hook("mail.a", { on: "ticket.repyl" }),
    hook("app.b", { after: ["app.b"] }),
    { ...hook("csat.a", { at: "never" }), package: "@kite/csat" },
    hook("app.c", { writes: [] }),
    hook("app.c"),
    { owner: "app", hook: 5 },
  ];
  const expected = [
    ...["app: app.b", "app: app.c: id + app: app.c: id", "app: app.c: writes", "app: hooks[3]"],
    ...["csat (@kite/csat): csat.a: at", "mail: mail.a: on"],
  ];
  assert.deepEqual(placesOf(...hooks), expected);
});

test("RFC 20 rule 26: a later change to a definition has no effect", async () => {
  const given = { id: "csat.a", on: "ticket.status", at: "change", writes: ["csat.survey"], run };
  const outcome = order([{ owner: "csat", hook: given }, hook("csat.b", { optional: true })]);
  given.writes.push("ticket");
  given.run = async () => assert.fail();
  assert.ok(outcome.ok);
  assert.equal(outcome.hooks.of("before", "ticket.reply")[0]?.optional, true);
  assert.deepEqual(outcome.hooks.of("change", "ticket.status")[0], {
    ...{ owner: "csat", id: "csat.a", on: "ticket.status", at: "change", optional: false },
    ...{ writes: ["csat.survey"], calls: [], emits: [], run },
  });
});
