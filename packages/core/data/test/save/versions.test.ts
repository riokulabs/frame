import assert from "node:assert/strict";
import { test } from "node:test";
import { type PartOf, sightings } from "../../src/save/versions.ts";

const right = "ticket.update";
const part = (place: number, name = "ticket.raise", asked = false): PartOf => ({ place, name, asked });
const id = "ticket 1";
const locks = async (wanted: readonly { readonly id: string }[]) => wanted.map((one) => one.id);

/** Locks what step 9 of an action locks, unless it was locked before. */
async function begin(seen: ReturnType<typeof sightings>, own: PartOf, isLocked = false) {
  const since = seen.now();
  await seen.noting(async (wanted) => (isLocked ? [] : locks(wanted)))([{ collection: undefined as never, id }]);
  seen.loaded([id], since);
  seen.began(own);
}

test("RFC 24 rule 14: an action of the model that code calls counts only with what the code saw", async () => {
  const model = part(1, right);
  const target = sightings();
  await begin(target, part(0));
  await begin(target, model, true);
  assert.equal(target.isSafe(model, id, right), true);

  // The code read it, and only then it was locked for the action that it calls.
  const stale = sightings();
  stale.began(part(0));
  stale.read(part(0), id);
  await begin(stale, model);
  assert.equal(stale.isSafe(model, id, right), false);
  assert.equal(stale.isSafe(part(0), id, right), false);

  // Locked by one call, and named by the next one: what the code read before is as old as it was.
  await begin(stale, part(2, right), true);
  assert.equal(stale.isSafe(part(2, right), id, right), false);
  stale.read(part(0), id);
  assert.equal(stale.isSafe(part(0), id, right), true);
  assert.equal(stale.isSafe(part(2, right), id, right), true);
});

test("RFC 24 rule 14: an action of the model that the request itself named never goes without a version", async () => {
  const seen = sightings();
  const asked = part(0, right, true);
  await begin(seen, asked);
  seen.read(asked, id);
  assert.equal(seen.isSafe(asked, id, right), false);
});
