import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { test } from "node:test";
import type { Engine } from "./database.ts";
import { type CutOrder, type LineSaid, openLine } from "./line.ts";

const packet = (...content: readonly (number | string)[]) => {
  const all = Buffer.concat(content.map((one) => (typeof one === "string" ? Buffer.from(one) : Buffer.of(one))));
  return Buffer.concat([Buffer.from([all.length, 0, 0, 0]), all]);
};
const question = (text: string) =>
  Buffer.concat([Buffer.from([0x51, 0, 0, 0, text.length + 5]), Buffer.from(`${text}\0`)]);
const [begin, commit] = [question("BEGIN READ WRITE"), question("COMMIT")];
const reading = question("BEGIN READ ONLY");
/** The driver of MariaDB: the text with "do it", and from then on only the number that the server gave it. */
const first = Buffer.concat([packet(0x16, "COMMIT"), packet(0x17, 0xff, 0xff, 0xff, 0xff, 0)]);
const again = packet(0x17, 7, 0, 0, 0, 0);
/** As the framework begins one on MariaDB, without the other settings. */
const starts = packet(0x03, "SET NAMES utf8mb4, transaction_read_only = 0, autocommit = 0");
const startsReading = packet(0x03, "SET NAMES utf8mb4, transaction_read_only = 1, autocommit = 0");

/** What a server hears for each thing that it says, while the line has the order to cut the next one that saves. */
async function heardBy(
  engine: Engine,
  answer: (data: Buffer) => Buffer,
  cases: readonly (readonly Buffer[])[],
  order: CutOrder = "saving",
) {
  const reached: Buffer[] = [];
  const database = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      reached.push(data);
      socket.write(answer(data));
    });
  });
  await once(database.listen(0, "127.0.0.1"), "listening");
  const said: LineSaid[] = [];
  const { port } = database.address() as AddressInfo;
  const line = await openLine({ engine, host: "127.0.0.1", port, say: (one) => said.push(one) });
  const heard: string[][] = [];
  for (const [index, questions] of cases.entries()) {
    const socket = connect(line.port, "127.0.0.1");
    const answers: string[] = [];
    for (const [place, one] of questions.entries()) {
      if (index > 0 && place === questions.length - 1) {
        line.order(order);
      }
      const next = Promise.race([once(socket, "data").then(() => "answer"), once(socket, "close").then(() => "cut")]);
      socket.write(one);
      answers.push(await next);
    }
    socket.destroy();
    heard.push(answers);
  }
  line.close();
  database.close();
  return { heard, reached, cuts: said.map((one) => (one.said === "cut" ? one.moment : one.said)) };
}

test("S-055.1 a connection is cut after the database has saved, and before it hears that it shall", async () => {
  const { heard, reached, cuts } = await heardBy("postgres", () => Buffer.from("C"), [
    [begin, commit],
    [begin, commit],
    [begin, commit],
    [reading, commit],
  ]);
  assert.deepEqual(heard, [
    ["answer", "answer"],
    ["answer", "cut"],
    ["answer", "cut"],
    ["answer", "answer"], // It had nothing to save.
  ]);
  assert.deepEqual(cuts, ["unanswered", "unheard"]);
  assert.equal(reached.filter((one) => one.equals(commit)).length, 3);
});

test("S-055.1 on MariaDB, a COMMIT that is only a number is cut too, and no other statement", async () => {
  const done = packet(0, 0, 0, 2, 0, 0, 0);
  const answer = (data: Buffer) => (data[4] === 0x16 ? Buffer.concat([packet(0, 7, 0, 0, 0, 0, 0, 0, 0), done]) : done);
  const { heard, reached, cuts } = await heardBy("mariadb", answer, [
    [starts, first, starts, again],
    [starts, first, starts, again],
    [starts, first, starts, again],
    [starts, first],
    [startsReading, first],
  ]);
  assert.deepEqual(heard, [
    ["answer", "answer", "answer", "answer"],
    ["answer", "answer", "answer", "cut"],
    ["answer", "answer", "answer", "cut"],
    ["answer", "cut"],
    ["answer", "answer"], // It had nothing to save.
  ]);
  assert.deepEqual(cuts, ["unanswered", "unheard", "unanswered"]);
  assert.equal(reached.filter((one) => one.equals(again)).length, 2);
});

test("S-055.1 only what saves a new customer without a repeat key is cut by the order for that, also if its text came long before", async () => {
  const sent = (letter: string, text: string) =>
    Buffer.concat([Buffer.from(letter), Buffer.from([0, 0, 0, text.length + 4]), Buffer.from(text, "latin1")]);
  const create = sent("P", 's_1\0WITH w0 AS (insert into "customer" (id) values ($1)) SELECT 1\0');
  const byName = sent("B", "\0s_1\0");
  const change = sent("P", 's_2\0update "customer" set name = $1\0');
  const key = sent("P", 's_3\0insert into "sys_request_key" (id) values ($1)\0');
  const inPostgres = await heardBy(
    "postgres",
    () => Buffer.from("C"),
    [
      [begin, commit],
      [begin, create, commit, begin, byName, commit],
      [begin, create, commit, begin, change, commit],
      [begin, key, create, commit],
    ],
    "creating",
  );
  const five = Array(5).fill("answer");
  assert.deepEqual(inPostgres.heard, [
    ["answer", "answer"],
    [...five, "cut"],
    [...five, "answer"],
    Array(4).fill("answer"),
  ]);
  assert.deepEqual(inPostgres.cuts, ["unanswered"]);

  const [several, saves] = [
    packet(3, "BEGIN NOT ATOMIC insert into `customer` (id) values (1); END"),
    packet(3, "COMMIT"),
  ];
  const done = packet(0, 0, 0, 2, 0, 0, 0);
  const inMariadb = await heardBy(
    "mariadb",
    () => done,
    [
      [starts, saves],
      [starts, several, saves],
    ],
    "creating",
  );
  assert.deepEqual(inMariadb.heard, [
    ["answer", "answer"],
    ["answer", "answer", "cut"],
  ]);
  assert.deepEqual(inMariadb.cuts, ["unanswered"]);
});
