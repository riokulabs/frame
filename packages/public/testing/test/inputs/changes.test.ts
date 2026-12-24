// An action that changes a record gets one that it can change (RFC 33 rules 24 and 25, S-024.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sample } from "@unpublished/testing";
import { tryActions } from "../../src/inputs/made.ts";
import { action, create, field } from "../support/catalog.ts";
import { madeUp, refused, type Sent, uuid } from "../support/made-up.ts";

const none = new Map<string, Sample>();
const optional = { required: false } as const;
const to = (collection: string) => field("id", { settings: { collection } });
const changing = { target: "id", takesVersion: true } as const;
const update = action(
  "rental.update",
  { id: to("rental"), name: field("text", optional) },
  { source: "collection", ...changing },
);
const catalog = [create("rental", { name: field("text") }), update];

/** As the framework: a value needs the version, and without one there is nothing to change. */
const likeAnApp = ({ action: name, input }: Sent) =>
  name === "rental.create"
    ? ({ ok: true, output: { id: uuid(1), version: 7 }, hidden: false, repeated: false } as const)
    : "name" in input && input["version"] !== 7
      ? refused("data.version_required")
      : undefined;

test("(S) RFC 33 rule 24: an update has the version of its new record, so it really changes a value", async () => {
  const { workspace, sent } = madeUp(likeAnApp);
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(untested, []);
  const { name, ...rest } = sent.at(-1)?.input ?? {};
  assert.deepEqual([rest, typeof name], [{ id: uuid(1), version: 7 }, "string"]);
  assert.deepEqual(tried[1]?.input, sent.at(-1)?.input);
});

test("(S) RFC 33 rule 25: an update that is refused is named, and one without a value does not count for it", async () => {
  const { workspace, sent } = madeUp((request) =>
    "name" in request.input && request.action === "rental.update" ? refused("rental.closed") : likeAnApp(request),
  );
  const { tried, untested } = await tryActions(catalog, { workspace, samples: none });
  assert.deepEqual(
    tried.map(({ action: { name } }) => name),
    ["rental.create"],
  );
  assert.deepEqual(untested, [{ owner: "app", name: "rental.update", why: "rental.closed" }]);
  assert.equal(sent.filter((request) => request.action === "rental.update").length, 1);
});

test("RFC 33 rule 24: a transition is tried once more with its record and version alone, because that changes the state", async () => {
  const fields = { id: to("rental"), note: field("text", optional) };
  const close = action("rental.close", fields, { source: "transition", ...changing });
  const { workspace, sent } = madeUp((request) =>
    "note" in request.input ? refused("rental.no_note") : likeAnApp(request),
  );
  const { untested } = await tryActions([...catalog, close], { workspace, samples: none });
  assert.deepEqual(untested, []);
  assert.deepEqual(sent.at(-1)?.input, { id: uuid(1), version: 7 });
});

test("RFC 33 rule 24: two records do not share one that each of them points to with the same relation", async () => {
  const { workspace, sent } = madeUp();
  const both = action("rental.swap", { one: to("rental"), other: to("rental") });
  await tryActions([both, create("rental", { shop: to("shop") }), create("shop", {})], { workspace, samples: none });
  const shops = sent
    .filter((request) => request.workspace === "w1" && request.action === "rental.create")
    .map(({ input }) => input["shop"]);
  assert.deepEqual([shops.length, new Set(shops).size], [2, 2]);
});
