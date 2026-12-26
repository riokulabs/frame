// Collections with every kind of relation, and random records in them.
import { idOf } from "../../save/support/desk.ts";
import type { Given } from "./deleting.ts";
import { link, modelOf } from "./models.ts";

/** Every kind of relation, also to the same collection and in circles. */
export const graph = modelOf(
  {
    box: [link("within", "box", "cascade"), link("beside", "box", "unlink"), link("needs", "item", "restrict")],
    item: [link("box", "box", "cascade", true), link("spare", "box", "unlink"), link("like", "item", "restrict")],
    log: [link("item", "item", "cascade", true)],
  },
  ["log"],
);
export const kinds: Readonly<Record<string, "cascade" | "unlink" | "restrict">> = {
  ...{ within: "cascade", beside: "unlink", needs: "restrict" },
  ...{ box: "cascade", spare: "unlink", like: "restrict", item: "cascade" },
};
const [boxes, items, logs] = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10],
].map((all) => all.map(idOf)) as [string[], string[], string[]];
export type GraphRecord = Given & { readonly values: Readonly<Record<string, string | null>> };

/** The same for the same seed, so that a failure can be repeated (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return <T>(all: readonly T[]): T => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return all[Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * all.length)] as T;
  };
}
export function recordsFrom(seed: number): readonly GraphRecord[] {
  const random = randomFrom(seed);
  const maybe = (all: readonly string[]) => (random([true, false, false]) ? random(all) : null);
  return [
    ...boxes.map((id) => ({
      ...{ collection: "box", id, values: { within: maybe(boxes), beside: maybe(boxes), needs: maybe(items) } },
    })),
    ...items.map((id) => ({
      ...{ collection: "item", id, values: { box: random(boxes), spare: maybe(boxes), like: maybe(items) } },
    })),
    ...logs.map((id) => ({ collection: "log", id, values: { item: random(items) } })),
  ];
}
