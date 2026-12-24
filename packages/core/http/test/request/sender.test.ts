// From which address a request comes (RFC 47 rules 6 and 7).
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { proxiesOf, senderOf } from "../../src/request/sender.ts";
import { freePort, send } from "../support/connection.ts";

const person = "198.51.100.7";
const proxies = proxiesOf(["10.0.0.5", "192.0.2.0/24", "fd00::/8", "::ffff:172.16.0.0/108"]);
const sender = (forwarded?: string, connection = "10.0.0.5") => senderOf(connection, forwarded, proxies);

test("(S) RFC 47 rule 6: behind one proxy and behind two, it is the last address that no proxy has", () => {
  assert.equal(sender(person), person);
  assert.equal(sender(`${person}, 192.0.2.9`), person);
  assert.equal(sender(`${person}, fd12::1, 172.31.0.1`), person);
  assert.equal(sender(undefined, person), person);
});

test("(S) RFC 47 rule 6: what the sender wrote first counts for nothing", () => {
  assert.equal(sender(`203.0.113.1, ${person}`), person);
  assert.equal(sender(`10.0.0.5, 203.0.113.1, ${person}, 192.0.2.9`), person);
  assert.equal(sender(`unknown, ${person}`), person);
});

test("(S) RFC 47 rule 6: an address that is not named is the sender, whatever the header says", () => {
  for (const connection of [person, "10.0.0.6", "::1", "fe80::1"]) {
    assert.equal(sender("203.0.113.1", connection), connection);
  }
  assert.equal(senderOf("127.0.0.1", person, proxiesOf([])), "127.0.0.1");
});

test("(S) RFC 47 rule 6: an address with a zone is the one without it, for a proxy and for a sender", () => {
  const named = proxiesOf(["fe80::1"]);
  assert.equal(senderOf("fe80::1%eth0", person, named), person);
  assert.equal(senderOf("fe80::2%eth0", person, named), "fe80::2");
});

test("RFC 47 rule 6: if every address is that of a proxy, it is the first one", () => {
  assert.equal(sender("192.0.2.1, 192.0.2.2"), "192.0.2.1");
});

test("RFC 47 rule 7: a port and the brackets of IPv6 are left out", () => {
  assert.equal(sender(`${person}:51000`), person);
  assert.equal(sender("[2001:db8::7]:51000"), "2001:db8::7");
  assert.equal(sender("[2001:db8::7]"), "2001:db8::7");
  assert.equal(sender("2001:0DB8:0::7"), "2001:db8::7");
});

test("(S) RFC 47 rule 7: an address of IPv4 in either form of IPv6 is that address, also at the other end", () => {
  for (const form of ["::ffff:198.51.100.7", "::ffff:c633:6407", "0:0:0:0:0:FFFF:C633:6407", "[::ffff:c633:6407]:80"]) {
    assert.equal(sender(form), person, form);
  }
  assert.equal(sender("203.0.113.1", `::ffff:${person}`), person);
  assert.equal(sender(person, "::ffff:10.0.0.5"), person);
  assert.equal(sender(person, "::ffff:a00:5"), person);
});

test("(S) RFC 47 rule 7: an entry that is no address ends the search", () => {
  for (const wrong of [
    ...["unknown", "", " ", ",", "_hidden", "desk.example.com", "198.51.100.256", "198.51.100.7/32", "127.1"],
    ...["[198.51.100.7]", "[2001:db8::7", "2001:db8::7]", "fe80::1%eth0", `${person}:`, `${person}:x`, "0x7f.0.0.1"],
    ...[`"${person}"`, `for=${person}`, `${person}\u00a0`, "[::1]x"],
  ]) {
    assert.equal(sender(wrong), "10.0.0.5", wrong);
    assert.equal(sender(`${person}, ${wrong}, 192.0.2.9`), "192.0.2.9", wrong);
  }
});

test("(S) a header with 1,000 addresses gives the last that no proxy has", () => {
  const many = Array.from({ length: 1_000 }, (_, index) => `203.0.113.${index % 256}`);
  assert.equal(sender([...many, person].join(", ")), person);
  assert.equal(sender([person, ...many.map(() => "192.0.2.9")].join(",")), person);
});

test("(S) RFC 47 rule 7: two lines over a real connection count as one, in their order", async (t) => {
  const port = await freePort();
  const server = createServer(({ socket, headers }, response) => {
    const forwarded = headers["x-forwarded-for"] as string | undefined;
    response.end(`<${senderOf(socket.remoteAddress ?? "", forwarded, proxiesOf(["127.0.0.1"]))}>`);
  }).listen(port, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const heard = async (...lines: string[]) => {
    const text = ["GET / HTTP/1.1", "Host: a", "Connection: close", ...lines, "", ""].join("\r\n");
    return /<(.*)>/.exec(await send(port, text))?.[1];
  };
  assert.equal(await heard("X-Forwarded-For: 203.0.113.1", `x-forwarded-for: ${person}`), person);
  assert.equal(await heard(`X-Forwarded-For: ${person}`, "X-Forwarded-For: 127.0.0.1"), person);
  assert.equal(await heard("X-Forwarded-For:"), "127.0.0.1");
  assert.equal(await heard(), "127.0.0.1");
});

test("(S) RFC 47 rule 7: the time for a header grows evenly with it, also with a million spaces or 100,000 entries", () => {
  const [spaces, mixed] = [" ".repeat(1_000_000), " \t".repeat(500_000)];
  const cases: [forwarded: string, expected: string][] = [
    [`1${" ".repeat(16_000)}x`, "10.0.0.5"],
    ...[spaces, mixed].flatMap((run): [string, string][] => [
      [`1${run}x`, "10.0.0.5"],
      [`${run}${person}`, person],
      [`${person}${run}`, person],
      [`[2001:db8::7${run}]`, "10.0.0.5"],
      [`${person}${run}:51000`, "10.0.0.5"],
    ]),
    [",".repeat(100_000), "10.0.0.5"],
    [`${person}${",192.0.2.9".repeat(100_000)}`, person],
  ];
  for (const [index, [forwarded, expected]] of cases.entries()) {
    const begun = performance.now();
    assert.equal(sender(forwarded), expected, `case ${index}`);
    assert.ok(performance.now() - begun < 1000, `Case ${index} took too long.`);
  }
});

test("(S) RFC 47 rule 7: spaces and tabs at both ends are left out, and no other kind of space", () => {
  assert.equal(sender(` \t ${person}\t  `), person);
  assert.equal(sender(`203.0.113.1,\t${person} , 192.0.2.9`), person);
  for (const other of ["\u00a0", "\n", "\v", "\u2003"]) {
    assert.equal(sender(`${other}${person}`), "10.0.0.5", JSON.stringify(other));
    assert.equal(sender(`${person}${other}`), "10.0.0.5", JSON.stringify(other));
  }
});
