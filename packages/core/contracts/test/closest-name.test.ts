import assert from "node:assert/strict";
import { test } from "node:test";
import { closestName } from "@unpublished/contracts";

test("RFC 9 rule 16: the known name with the fewest other letters, and none that is further away than allowed", () => {
  const known = ["ticket.read", "ticket.close", "team.read"];
  assert.equal(closestName("ticket.reed", known), "ticket.read");
  assert.equal(closestName("ticket.read ", known), "ticket.read");
  assert.equal(closestName("tickt.raed", known), undefined);
  assert.equal(closestName("ticket.rea", known, 0), undefined);
  // Equally close: the first one, whatever the order of the list.
  assert.equal(closestName("bat", ["cat", "bad"]), "bad");
});
