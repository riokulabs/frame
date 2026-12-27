// The code for each is written as for one, and what they ask goes out together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { Together } from "../../src/live/live.ts";

test("what all of them ask at the same point is one question, and only one runs at a time", async () => {
  const together = new Together();
  const asked: string[] = [];
  let atOnce = 0;
  const question = (name: string) => async (all: readonly number[]) => {
    atOnce += 1;
    assert.equal(atOnce, 1);
    asked.push(`${name} ${all.join(" ")}`);
    await setTimeout(1);
    atOnce -= 1;
    return all.map((one) => `${name}${one}`);
  };
  const heard: string[] = [];
  const outcomes = await together.run(
    [1, 2, 3, 4, 5].map((one) => async () => {
      if (one === 5) {
        return; // It asks nothing, and nobody waits for it.
      }
      // Two of them ask another thing first, and one needs longer until it asks.
      const first = one < 3 ? together.ask("a", one, question("a")) : together.ask("b", one, question("b"));
      heard.push(await first);
      if (one === 4) {
        await setTimeout(5);
      }
      heard.push(await together.ask("c", one, question("c"), 3));
    }),
  );
  assert.deepEqual(asked, ["a 1 2", "b 3 4", "c 1 2 3", "c 4"]);
  assert.deepEqual(heard, ["a1", "a2", "b3", "b4", "c1", "c2", "c3", "c4"]);
  assert.ok(outcomes.every(({ status }) => status === "fulfilled"));
});

test("a question that fails is an error for those who asked it, and the others go on", async () => {
  const together = new Together();
  const fails = async () => Promise.reject(new Error("away"));
  const short = async () => [];
  const works = async (all: readonly number[]) => all;
  const outcomes = await together.run([
    async () => void (await together.ask("a", 1, fails)),
    async () => void (await together.ask("b", 2, short)),
    async () => assert.equal(await together.ask("c", 3, works), 3),
  ]);
  assert.deepEqual(
    outcomes.map(({ status }) => status),
    ["rejected", "rejected", "fulfilled"],
  );
});
