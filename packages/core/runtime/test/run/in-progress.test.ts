// Who gets into a server that is full or nearly so. The test moves the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newSignIns, strangers } from "@unpublished/database";
import { countRequests, type InProgress } from "../../src/run/in-progress.ts";

function made(most: number) {
  let now = 0;
  const counts = countRequests(most, () => now);
  /** Begins requests until one is refused, or `count` of them. */
  const fill = (line: string, count = Number.POSITIVE_INFINITY) => {
    const places: InProgress[] = [];
    while (places.length < count) {
      const place = counts.begin(line);
      if (typeof place === "string") {
        return { got: places.length, refusal: place, places };
      }
      places.push(place);
    }
    return { got: places.length, refusal: undefined, places };
  };
  const pass = (ms: number) => {
    now += ms;
  };
  return { counts, fill, pass };
}

test("the last one that gets in, and the first that does not", () => {
  // Alone: all, and a tenth more only for a line with fewer than 20.
  for (const [most, alone] of [
    [10, 11],
    [15, 16],
    [40, 40],
    [1000, 1000],
  ] as const) {
    const { fill, pass } = made(most);
    const { got, refusal, places } = fill("acme");
    assert.deepEqual([got, refusal], [alone, "full"], `${most} alone`);
    // Another one that comes to a full server still gets in, until there are a tenth more in all.
    const second = fill("birch");
    const more = Math.min(20, Math.floor(most * 1.1) - alone, Math.floor(most / 2));
    assert.equal(second.got, more, `${most}, the second`);
    // Beside another one it is half, and that says whose fault it is.
    for (const place of [...places, ...second.places]) {
      place.end();
    }
    const shared = fill("acme");
    assert.deepEqual([shared.got, shared.refusal], [Math.floor(most / 2), "share"], `${most} beside another one`);
    pass(60_000);
    assert.equal(fill("acme").refusal, "full", "nobody else asked for a minute");
  }
});

test("(S) strangers fill no more than half while a company is at work, and a company always gets its 20", () => {
  const { fill, pass } = made(1000);
  fill("acme", 1);
  const { got, refusal } = fill(strangers);
  assert.deepEqual([got, refusal], [500, "full"], "and it is never called their own fault");
  assert.equal(fill(newSignIns).got, 499);
  assert.equal(fill("acme").got, 19);
  pass(60_000);
  const alone = made(1000);
  assert.equal(alone.fill(strangers).got, 1000);
  assert.equal(alone.fill("acme").got, 20);
});

test("(S) no place is lost and none counts twice, whatever happens on the way", () => {
  const { counts, fill } = made(10);
  for (let round = 0; round < 2000; round += 1) {
    const place = counts.begin([strangers, newSignIns, "acme"][round % 3] ?? "");
    assert.ok(typeof place === "object", `round ${round}`);
    if (round % 2 === 0) {
      place.moveTo("acme");
    }
    if (round % 5 === 0) {
      assert.equal(place.becomeStream(), undefined);
      assert.equal(place.becomeStream(), undefined);
    }
    place.moveTo("birch");
    place.end();
    place.end();
    place.moveTo("acme");
    assert.equal(place.becomeStream(), undefined);
  }
  assert.equal(fill(strangers).got, 5, "beside a company");
  assert.equal(fill("acme").got, 5);
});

test("a stream gives its place as a request back, and counts among ten times as many", () => {
  const { counts, fill } = made(10);
  for (let count = 0; count < 100; count += 1) {
    const place = counts.begin("acme");
    assert.ok(typeof place === "object", `stream ${count}`);
    assert.equal(place.becomeStream(), undefined, `stream ${count}`);
  }
  const place = counts.begin("acme");
  assert.ok(typeof place === "object");
  assert.equal(place.becomeStream(), "full");
  assert.equal(fill("acme").got, 10, "it is still a request");
});
