// What the rules of an app add up to, once each `isReadable()` is written out (RFC 22 rules 14 and 39).
import type { CheckedCondition } from "@unpublished/conditions";
import { type Ref, safeText } from "@unpublished/contracts";
import { type Attributes, isReadableParam } from "./expand.ts";

/** What one condition brings, with its attributes written out. */
export interface Size {
  readonly values: number;
  /** Where it looks at other records. */
  readonly places: number;
  /** The collection of each `isReadable()`, as often as it stands there. */
  readonly readable: readonly Ref[];
}
/** One condition of a role or of a restriction. */
export interface Written {
  readonly right: string;
  readonly size: Size;
  /** Its file, the name of the export and the place in it. */
  readonly at: string;
}
type Counts = Pick<Size, "values" | "places">;

const most: Counts = { values: 500, places: 50 };
export const noSize: Size = { values: 0, places: 0, readable: [] };

const sum = (sizes: readonly Size[]): Size => ({
  values: sizes.reduce((all, { values }) => all + values, 0),
  places: sizes.reduce((all, { places }) => all + places, 0),
  readable: sizes.flatMap(({ readable }) => readable),
});
const onePlace = (inner: Size): Size => ({ ...inner, places: inner.places + 1 });

/** `condition` still has its attributes as params, so that each counts, wherever it stands. */
export function sizeOf(condition: CheckedCondition, attributes: Attributes): Size {
  const inside = (one: CheckedCondition) => sizeOf(one, attributes);
  if ("and" in condition || "or" in condition) {
    return sum(("and" in condition ? condition.and : condition.or).map(inside));
  }
  if ("not" in condition) {
    return inside(condition.not);
  }
  if ("relation" in condition) {
    const { relation: _, collection: __, ...parts } = condition;
    return onePlace(sum(Object.values(parts).map(inside)));
  }
  const { value, collection } = condition;
  if (isReadableParam(value)) {
    return onePlace({ ...noSize, readable: collection === undefined ? [] : [collection] });
  }
  const attribute = typeof value === "object" && "param" in value ? attributes.get(value.param) : undefined;
  if (attribute !== undefined) {
    return onePlace(attribute.size);
  }
  return { ...noSize, values: Array.isArray(value) ? value.length : value === undefined ? 0 : 1 };
}

type Refuse = (problem: {
  readonly where: readonly string[];
  readonly message: string;
  readonly fix: string;
  /** Those that the message names, whole. */
  readonly rights: readonly string[];
}) => void;

/** All roles together, because somebody can have any of them. `readingOf` gives the right for reading a collection. */
export function checkTogether(all: readonly Written[], readingOf: (collection: Ref) => string, refuse: Refuse): void {
  const byRight = Map.groupBy(all, ({ right }) => right);
  const followed = new Map(
    [...byRight].map(([right, own]) => [right, own.flatMap(({ size }) => size.readable.map(readingOf))]),
  );
  refuseCircles(byRight, followed, readingOf, refuse);
  const counted = new Map<string, Counts>();
  const count = (right: string): Counts => {
    const known = counted.get(right);
    if (known !== undefined) {
      return known;
    }
    counted.set(right, noSize); // One that leads back here was refused above.
    const parts = [...(byRight.get(right) ?? []).map(({ size }) => size), ...(followed.get(right) ?? []).map(count)];
    const total = {
      values: parts.reduce((sofar, { values }) => sofar + values, 0),
      places: parts.reduce((sofar, { places }) => sofar + places, 0),
    };
    counted.set(right, total);
    return total;
  };
  const isOver = (right: string) => count(right).values > most.values || count(right).places > most.places;
  for (const [right, own] of byRight) {
    // Whatever follows one that is too large is too large as well. Only the first one is to be corrected.
    if (!isOver(right) || (followed.get(right) ?? []).some(isOver)) {
      continue;
    }
    const { values, places } = count(right);
    const what = [
      ...(values > most.values ? [`have ${values} values, and ${most.values} are allowed`] : []),
      ...(places > most.places ? [`look at other records in ${places} places, and ${most.places} are allowed`] : []),
    ];
    const message = `All conditions for ${safeText(right)} together, with each \`isReadable()\` written out, ${what.join(". They ")}.`;
    const where = own.filter(({ size }) => size.values + size.places > 0).map(({ at }) => at);
    const fix = "compare with a field or an attribute in place of a long list, or follow fewer relations.";
    refuse({ where, message, fix, rights: [right] });
  }
}

/** One problem for all rules that lead to each other, with each place where one of them follows another. */
function refuseCircles(
  byRight: ReadonlyMap<string, readonly Written[]>,
  followed: ReadonlyMap<string, readonly string[]>,
  readingOf: (collection: Ref) => string,
  refuse: Refuse,
): void {
  const reached = new Map([...followed.keys()].map((right) => [right, reachedFrom(right, followed)]));
  const isTogether = (one: string, other: string) =>
    reached.get(one)?.has(other) === true && reached.get(other)?.has(one) === true;
  const done = new Set<string>();
  for (const right of followed.keys()) {
    if (done.has(right) || !isTogether(right, right)) {
      continue;
    }
    const circle = [...followed.keys()].filter((other) => isTogether(right, other));
    for (const one of circle) {
      done.add(one);
    }
    const where = circle.flatMap((one) =>
      (byRight.get(one) ?? [])
        .filter(({ size }) => size.readable.some((collection) => circle.includes(readingOf(collection))))
        .map(({ at }) => at),
    );
    const message = `These rules follow each other in a circle with \`isReadable()\`: ${circle.map(safeText).join(", ")}.`;
    const fix = "write out the condition of one of them in place of its `isReadable()`.";
    refuse({ where, message, fix, rights: circle });
  }
}

/** All that it leads to, over any number of steps. Itself only if it leads back. */
function reachedFrom(start: string, followed: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  const found = new Set<string>();
  const open = [start];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const right of followed.get(next) ?? []) {
      if (!found.has(right)) {
        found.add(right);
        open.push(right);
      }
    }
  }
  return found;
}
