import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asker } from "@unpublished/access";
import { countedAs } from "../../src/run/counted-caller.ts";

test("(S) a member, each of their tokens and each network of senders count by themselves", () => {
  const signedIn = (asker: Asker) => countedAs(asker, () => assert.fail("Nobody has to know the address."));
  const token = (id: string) => signedIn({ kind: "token", token: id, member: "ana", scope: "everything" });
  const from = (sender: string) => countedAs(undefined, () => sender);
  const all = [signedIn({ kind: "member", member: "ana" }), signedIn({ kind: "member", member: "tom" })];
  all.push(token("1"), token("2"), from("192.0.2.1"), from("192.0.2.2"), from("2001:db8::1"), from("2001:db8:0:1::1"));
  assert.equal(new Set(all).size, 8);
  assert.equal(from("2001:db8::1"), from("2001:db8::ffff:1"));
  assert.throws(() => countedAs(undefined, () => assert.fail("unknown")), { message: "unknown" });
});
