// Who counts as the sender of a request that came over a connection, or that a program handed in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCountedSender, usableAddress, watchProxies } from "../../src/request/count-sender.ts";
import { givenBody } from "../../src/request/given-body.ts";
import { proxiesOf } from "../../src/request/sender.ts";

const from = (address: unknown, forwarded?: string) => ({
  address: usableAddress(address),
  incoming: givenBody(new Request("http://a/"), forwarded === undefined ? {} : { "x-forwarded-for": forwarded }),
});
function counting({ proxies = [] as string[], inDevelopment = false } = {}) {
  const events: string[] = [];
  const options = {
    ...{ proxies: proxiesOf(proxies), inDevelopment },
    report: ({ event }: { event: string }) => events.push(event),
  };
  return { events, senderOf: makeCountedSender(options), watch: watchProxies(options) };
}
const unusable = [undefined, null, "", " ", "1.2.3.4, 5.6.7.8", "1.2.3.4 5.6.7.8", "1.2.3.4:80", "[::1]:80", "a", 1];

test("one address of IPv4 or IPv6 is taken, in one way of writing it", () => {
  const { senderOf } = counting();
  assert.equal(senderOf(from("1.2.3.4")), "1.2.3.4");
  assert.equal(senderOf(from("::ffff:1.2.3.4")), "1.2.3.4");
  assert.equal(senderOf(from("2001:db8::1")), "2001:db8::1");
});

test("(S) in production, nobody shares a count because the address is missing: it fails, and the log hears it once", () => {
  const { senderOf, events } = counting();
  for (const address of unusable) {
    assert.throws(() => senderOf(from(address)), { code: "server.sender_unknown" }, String(address));
  }
  assert.deepEqual(events, ["server.sender_unknown"]);
});

test("in development, a request without an address comes from this computer", () => {
  const { senderOf, events } = counting({ inDevelopment: true });
  for (const address of unusable) {
    assert.equal(senderOf(from(address)), "127.0.0.1", String(address));
  }
  assert.deepEqual(events, []);
});

test("(S) what a stranger writes into X-Forwarded-For counts for nothing without a proxy that was named", () => {
  const header = "9.9.9.9, 198.51.100.7";
  assert.equal(counting().senderOf(from("1.2.3.4", header)), "1.2.3.4");
  assert.equal(counting({ proxies: ["10.0.0.5"] }).senderOf(from("1.2.3.4", header)), "1.2.3.4");
  assert.equal(counting({ proxies: ["10.0.0.5"] }).senderOf(from("10.0.0.5", header)), "198.51.100.7");
  assert.throws(() => counting({ proxies: ["10.0.0.5"] }).senderOf(from(undefined, header)));
});

test("a proxy that nobody named is reported, but not if the program has read the address out of the header", () => {
  const { watch, events } = counting();
  watch(from("198.51.100.7", "198.51.100.7"));
  watch(from(undefined, "198.51.100.7"));
  assert.deepEqual(events, []);
  watch(from("10.0.0.5", "198.51.100.7"));
  watch(from("10.0.0.5", "198.51.100.7"));
  assert.deepEqual(events, ["server.unknown_proxy"]);
});
