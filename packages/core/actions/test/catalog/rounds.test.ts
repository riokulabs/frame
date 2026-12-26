// How code rounds is checked at the start, and whoever looks at an action or a hook sees it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { defineAction, serviceKind } from "@unpublished/contracts";
import { orderHooks } from "../../src/run/hook-order.ts";
import type { GivenHook } from "../../src/run/read-hook.ts";
import { model } from "../fixtures/helpdesk-model.ts";

const run = async () => ({});
const catalogOf = (rounds?: unknown) =>
  makeCatalog(model, [
    {
      owner: "app",
      definitions: [
        defineAction("ticket.bill", {
          ...{ summary: "Bills it", input: {}, output: {}, risk: "low", run },
          ...(rounds !== undefined && { rounds }),
        } as never),
      ],
    },
  ]);
const made = catalogOf();
assert.ok(made.ok);
const { actions } = made;
const order = (hooks: readonly GivenHook[]) => orderHooks({ model, actions, plugins: ["csat", "legal"], hooks });
const hook = (id: string, more: object): GivenHook => ({
  owner: id.slice(0, id.indexOf(".")),
  hook: { id, on: "ticket.bill", at: "before", run, ...more },
});
const serviceWith = (rounds: unknown) => {
  const definition = { kind: "service", name: "pricing", create: () => ({ go: run }), rounds } as never;
  return { kind: "service", name: "pricing", owner: "app", file: "services/pricing.ts", definition } as const;
};

const cent = { digits: 2, rule: "half to even" } as const;

test("a wrong way to round stops the start with its place, in an action, in a hook and in a service", () => {
  const getter = Object.defineProperty({}, "price", { enumerable: true, get: () => assert.fail("a getter was run") });
  const wrong: readonly [rounds: unknown, ...places: string[]][] = [
    ...[-1, 39, 1.5, "2"].map((digits): [unknown, string] => [{ price: { ...cent, digits } }, "rounds.price.digits"]),
    [{ price: { ...cent, rule: "up" } }, "rounds.price.rule"],
    [{ price: { digits: 2 }, tax: { rule: "toward zero" } }, "rounds.price.rule", "rounds.tax.digits"],
    [{ Price: cent }, "rounds"],
    [{ "a-b": cent }, "rounds"],
    [{ price: { ...cent, up: true } }, "rounds.price.up"],
    [{ price: 2 }, "rounds.price"],
    [getter, "rounds.price"],
    [[cent], "rounds"],
  ];
  for (const [rounds, ...places] of wrong) {
    const action = catalogOf(rounds);
    const ofHook = order([hook("app.a", { rounds })]);
    assert.ok(!action.ok && !ofHook.ok, JSON.stringify(rounds));
    for (const [head, code, problems] of [
      ["app: ticket.bill: ", "action.invalid_definition", action.problems],
      ["app: app.a: ", "action.invalid_hook", ofHook.problems],
    ] as const) {
      assert.deepEqual(
        problems.map((one) => [
          one.code,
          one.where
            .join()
            .replace(head, "")
            .replace(/\["?[\w-]+"?\]$/u, ""),
        ]),
        places.map((place) => [code, place]),
      );
    }
    const problems = serviceKind.check([serviceWith(rounds)], undefined);
    assert.deepEqual(
      problems.map(({ code }) => code),
      places.map(() => "service.invalid"),
    );
    assert.match(problems[0]?.message ?? "", /^The service pricing: rounds/u);
  }
  for (const digits of [0, 38]) {
    assert.ok(catalogOf({ price: { ...cent, digits } }).ok);
  }
});

test("the catalog and the runner show how each action and each hook rounds, and a later change has no effect", () => {
  const rounds = { tax: { digits: 4, rule: "toward zero" }, price: { ...cent } };
  const outcome = catalogOf(rounds);
  assert.ok(outcome.ok);
  const shown = (from: typeof outcome) => from.actions.catalog.find(({ name }) => name === "ticket.bill")?.rounds;
  const own = { price: { ...cent } as { digits: number; rule: string } };
  const hooks = [
    hook("legal.b", { rounds: own }),
    hook("csat.z", { rounds: { price: { digits: 0, rule: "toward zero" } } }),
    hook("app.none", {}),
    hook("app.c", { on: "ticket.status", at: "change", rounds: { fee: cent } }),
  ];
  const orders = [order(hooks), order(hooks.toReversed())];
  rounds.tax.digits = 1;
  own.price.digits = 1;
  assert.deepEqual(Object.entries(shown(outcome) ?? {}), [
    ["price", cent],
    ["tax", { digits: 4, rule: "toward zero" }],
  ]);
  assert.deepEqual(shown(made), {});
  for (const one of orders) {
    assert.deepEqual(one.ok && one.hooks.rounds, [
      { owner: "app", hook: "app.c", on: "ticket.status", rounds: { fee: cent } },
      { owner: "csat", hook: "csat.z", on: "ticket.bill", rounds: { price: { digits: 0, rule: "toward zero" } } },
      { owner: "legal", hook: "legal.b", on: "ticket.bill", rounds: { price: cent } },
    ]);
  }
});
