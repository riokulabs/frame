import assert from "node:assert/strict";
import { test } from "node:test";
import { isInside } from "../src/inside.ts";

/** The networks of RFC 48 rule 19: the address before, the first, the last and the one after. */
const networks4 = [
  [undefined, "0.0.0.0", "0.255.255.255", "1.0.0.0"],
  ["9.255.255.255", "10.0.0.0", "10.255.255.255", "11.0.0.0"],
  ["100.63.255.255", "100.64.0.0", "100.127.255.255", "100.128.0.0"],
  ["126.255.255.255", "127.0.0.0", "127.255.255.255", "128.0.0.0"],
  ["169.253.255.255", "169.254.0.0", "169.254.255.255", "169.255.0.0"],
  ["172.15.255.255", "172.16.0.0", "172.31.255.255", "172.32.0.0"],
  ["191.255.255.255", "192.0.0.0", "192.0.0.255", "192.0.1.0"],
  ["192.0.1.255", "192.0.2.0", "192.0.2.255", "192.0.3.0"],
  ["192.88.98.255", "192.88.99.0", "192.88.99.255", "192.88.100.0"],
  ["192.167.255.255", "192.168.0.0", "192.168.255.255", "192.169.0.0"],
  ["198.17.255.255", "198.18.0.0", "198.19.255.255", "198.20.0.0"],
  ["198.51.99.255", "198.51.100.0", "198.51.100.255", "198.51.101.0"],
  ["203.0.112.255", "203.0.113.0", "203.0.113.255", "203.0.114.0"],
  ["223.255.255.255", "224.0.0.0", "255.255.255.255", undefined],
  ["168.63.129.15", "168.63.129.16", "168.63.129.16", "168.63.129.17"],
] as const;
const all = "ffff:ffff:ffff:ffff:ffff:ffff";
const networks6 = [
  [undefined, "::", `1fff:ffff:${all}`, undefined],
  [undefined, "4000::", `ffff:ffff:${all}`, undefined],
  [`2000:ffff:${all}`, "2001::", `2001:1ff:${all}`, "2001:200::"],
  [`2001:db7:${all}`, "2001:db8::", `2001:db8:${all}`, "2001:db9::"],
  [`2001:ffff:${all}`, "2002::", `2002:ffff:${all}`, "2003::"],
  [`3ffe:ffff:${all}`, "3fff::", `3fff:fff:${all}`, "3fff:1000::"],
] as const;

test("RFC 48 rule 19: (S) each network is inside, and the addresses beside it are not", () => {
  for (const [before, first, last, after] of [...networks4, ...networks6]) {
    assert.deepEqual([first, last].map(isInside), [true, true], first);
    for (const beside of [before, after]) {
      assert.equal(beside !== undefined && isInside(beside), false, beside);
    }
  }
  assert.deepEqual(["2000::", `3fff:1000:${all}`].map(isInside), [false, false]);
});

test("RFC 48 rule 19: (S) an address of IPv4 in one of IPv6 counts as that address", () => {
  for (const [before, first, last, after] of networks4) {
    for (const start of ["::ffff:", "64:ff9b::"]) {
      assert.deepEqual(
        [first, last].map((one) => isInside(start + one)),
        [true, true],
        start + first,
      );
      for (const beside of [before, after]) {
        assert.equal(beside !== undefined && isInside(start + beside), false, `${start}${beside}`);
      }
    }
  }
  assert.equal(isInside("::ffff:7f00:1"), true);
  assert.equal(isInside("0:0:0:0:0:FFFF:0808:0808"), false);
  // Neither is one of the two networks: the one beside them, and the old form without `ffff`.
  assert.deepEqual(["64:ff9b:1::8.8.8.8", "64:ff9b::1:808:808", "::fffe:8.8.8.8", "::8.8.8.8"].map(isInside), [
    ...[true, true, true, true],
  ]);
});

test("RFC 48 rule 19: (S) what is no address is never outside", () => {
  const texts = [
    "",
    "shop.example.com",
    "0x7f.1",
    "2130706433",
    "[2003::1]",
    "8.8.8.8 ",
    "8.8.8",
    "08.8.8.8",
    "2003::g",
  ];
  for (const text of [...texts, "8.8.8.8\n", "::ffff:8.8.8", "2003::1/64"]) {
    assert.equal(isInside(text), true, JSON.stringify(text));
  }
  assert.deepEqual(["fe80::1%eth0", "2003::1%eth0"].map(isInside), [true, true]);
});
