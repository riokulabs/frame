// What shows how an app rounds: each service, and each route that is no action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type RegistryEntry, service } from "@unpublished/contracts";
import { codeRoundsIn } from "../../src/prepare/code-rounds.ts";

test("each service and each route that only reads is shown with its owner, and one that is an action or rounds nothing is not", () => {
  const rounds = { price: { digits: 2, rule: "half to even" } } as const;
  const make = () => ({ go: () => 1 });
  const services = [
    ["tax", "tax", service("tax", { rounds }, make)],
    ["app", "pricing", service("pricing", { rounds }, make)],
    ["app", "plain", service("plain", make)],
  ] as const;
  const found = codeRoundsIn(
    [
      { name: "GET /quote", rounds },
      { name: "GET /rates", plugin: "tax", rounds },
      { name: "GET /plain", rounds: {} },
      { name: "POST /bill", action: "price.bill", rounds },
    ],
    services.map(([owner, name, definition]): RegistryEntry => {
      return { kind: "service", owner, name, file: "a.ts", definition };
    }),
  );
  assert.deepEqual(found, [
    { kind: "route", owner: "app", name: "GET /quote", rounds },
    { kind: "route", owner: "tax", name: "GET /rates", rounds },
    { kind: "service", owner: "app", name: "pricing", rounds },
    { kind: "service", owner: "tax", name: "tax", rounds },
  ]);
});
