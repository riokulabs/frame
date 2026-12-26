// What shows how an app rounds: each service, and each route that is no action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type RegistryEntry, route, service } from "@unpublished/contracts";
import { codeRoundsIn } from "../../src/prepare/code-rounds.ts";

test("each service and each route that only reads is shown with its owner, and one that is an action or rounds nothing is not", () => {
  const cent = { digits: 2, rule: "half to even" } as const;
  const rounds = { rounds: { price: cent } };
  const handle = () => "";
  const make = () => ({ go: () => 1 });
  const entries = [
    ["tax", "service", "tax", service("tax", rounds, make)],
    ["app", "service", "pricing", service("pricing", rounds, make)],
    ["app", "service", "plain", service("plain", make)],
    ["app", "route", "GET /quote", route("GET /quote", { ...rounds, handle })],
    ["app", "route", "GET /plain", route("GET /plain", { handle })],
    ["app", "route", "POST /bill", route("POST /bill", { ...rounds, writes: ["price"], action: "price.bill", handle })],
  ] as const;
  const found = codeRoundsIn(
    entries.map(([owner, kind, name, definition]): RegistryEntry => ({ kind, owner, name, file: "a.ts", definition })),
  );
  assert.deepEqual(
    found.map(({ kind, owner, name }) => [kind, owner, name]),
    [
      ["route", "app", "GET /quote"],
      ["service", "app", "pricing"],
      ["service", "tax", "tax"],
    ],
  );
  assert.deepEqual(found[0]?.rounds, { price: cent });
});
