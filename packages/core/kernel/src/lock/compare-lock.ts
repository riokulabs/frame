// Says how an app differs from what its lock file records (RFC 15 rules 32 to 38).
import {
  type JsonPlace,
  type LockDifference,
  type LockFile,
  numberText,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { shownSteps } from "../shown.ts";

/** One difference inside a manifest. `said` is what its text says after the place. */
interface Change extends Pick<LockDifference, "kind" | "recorded" | "found"> {
  place: JsonPlace;
  said: string;
}
type OneSided = "gone" | "new";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Such a list is compared by what it holds (rule 35). */
const isTextSet = (list: readonly unknown[]): list is readonly string[] =>
  list.every((entry) => typeof entry === "string") && new Set(list).size === list.length;

/** Undefined if there is none, which no JSON holds. */
const ownValue = <T>(values: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(values, name) ? values[name] : undefined;

const namesOf = (...objects: object[]): string[] =>
  [...new Set(objects.flatMap(Object.keys))].sort((a, b) => (a < b ? -1 : 1));

/** The longest safe form that is not cut (RFC 8 rule 39). */
const longest = 216;

/** How many units at their start are the same. */
function sameStart(a: string, b: string): number {
  let same = 0;
  while (same < a.length && a[same] === b[same]) {
    same += 1;
  }
  return same;
}

/** A long text is shown from a little before the first character that makes it another one than all of `others` (rule 38). */
function shownText(text: string, others: readonly string[]): string {
  const whole = safeValue(text);
  if (whole.length <= longest) {
    return whole;
  }
  const same = others.reduce((most, other) => Math.max(most, sameStart(text, other)), 0);
  // A character of two units is not taken apart.
  const first = (text.codePointAt(same - 1) ?? 0) > 0xffff ? same - 1 : same;
  const before = [...text.slice(0, first)];
  return before.length > 10 ? `...${safeValue(before.slice(-10).join("") + text.slice(first))}` : whole;
}

function shown(value: unknown, other?: unknown): string {
  if (typeof value === "string") {
    return shownText(value, typeof other === "string" ? [other] : []);
  }
  return typeof value === "number" ? numberText(value) : safeValue(value);
}

const oneSided = (kind: OneSided, place: JsonPlace, value: unknown, said: string): Change => ({
  ...{ place, kind, said },
  ...(kind === "gone" ? { recorded: value } : { found: value }),
});

const inList = (kind: OneSided, place: JsonPlace, text: string, others: readonly string[]): Change =>
  oneSided(kind, place, text, `${kind === "gone" ? "no longer has" : "now has"} ${shownText(text, others)}`);

/** Everything in a value that has nothing of its kind on the other side, each value by itself (rule 34). */
function allIn(kind: OneSided, place: JsonPlace, value: unknown): Change[] {
  if (isObject(value) && Object.keys(value).length > 0) {
    return namesOf(value).flatMap((name) => allIn(kind, [...place, name], value[name]));
  }
  if (Array.isArray(value) && value.length > 0) {
    const list: readonly unknown[] = value;
    return isTextSet(list)
      ? list.map((text) => inList(kind, place, text, []))
      : list.flatMap((entry, index) => allIn(kind, [...place, index], entry));
  }
  return value === undefined ? [] : [oneSided(kind, place, value, `is ${kind}: ${shown(value)}`)];
}

/**
 * The two of `sorted` between which `text` belongs. One of them begins like it for the longest, so that a list of
 * thousands of long texts is not compared each with each.
 */
function neighbours(text: string, sorted: readonly string[]): string[] {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((sorted[middle] ?? "") < text) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return sorted.slice(Math.max(0, low - 1), low + 1);
}

function changesInTexts(place: JsonPlace, recorded: readonly string[], found: readonly string[]): Change[] {
  const [before, now] = [new Set(recorded), new Set(found)];
  const stayed = found.filter((text) => before.has(text));
  const isInOrder = recorded.filter((text) => now.has(text)).every((text, index) => text === stayed[index]);
  // By their UTF-16 units, as `<` and `sameStart` compare them.
  const [sortedBefore, sortedNow] = [[...recorded].sort(), [...found].sort()];
  const gone = recorded.filter((text) => !now.has(text));
  const added = found.filter((text) => !before.has(text));
  return [
    ...gone.map((text) => inList("gone", place, text, neighbours(text, sortedNow))),
    ...added.map((text) => inList("new", place, text, neighbours(text, sortedBefore))),
    ...(isInOrder ? [] : [{ place, kind: "order", said: "has another order" } satisfies Change]),
  ];
}

/** `recorded` and `found` are undefined where that side has nothing. */
function changesIn(place: JsonPlace, recorded: unknown, found: unknown): Change[] {
  if (isObject(recorded) && isObject(found)) {
    return namesOf(recorded, found).flatMap((name) =>
      changesIn([...place, name], ownValue(recorded, name), ownValue(found, name)),
    );
  }
  if (Array.isArray(recorded) && Array.isArray(found)) {
    return isTextSet(recorded) && isTextSet(found)
      ? changesInTexts(place, recorded, found)
      : Array.from({ length: Math.max(recorded.length, found.length) }, (_, index) =>
          changesIn([...place, index], recorded[index], found[index]),
        ).flat();
  }
  if (recorded === found) {
    return [];
  }
  const isSingle = (value: unknown) => value === null || (typeof value !== "object" && value !== undefined);
  return isSingle(recorded) && isSingle(found)
    ? [{ place, kind: "changed", recorded, found, said: `was ${shown(recorded, found)}, is ${shown(found, recorded)}` }]
    : [...allIn("gone", place, recorded), ...allIn("new", place, found)];
}

/** As RFC 9 rule 17 has it: the outer name bare, and the steps from there in brackets. */
const shownPlace = ([outer, ...inner]: JsonPlace): string => safeText(String(outer)) + shownSteps(inner);

/** `name` is that of the capability or the plugin in `of`. */
function differenceIn(of: Pick<LockDifference, "capability" | "plugin">, name: string, change: Change): LockDifference {
  const { place, said, ...rest } = change;
  const at = shownPlace(place);
  return { ...of, place: at, ...rest, text: `${safeText(name)}: ${at} ${said}` };
}

type Capability = LockFile["capabilities"][string];
type Plugin = LockFile["plugins"][string];
/** At least one side has it. */
type Pair<T> = { name: string } & ({ recorded: T; found: T | undefined } | { recorded: undefined; found: T });

const inPairs = <T>(recorded: Readonly<Record<string, T>>, found: Readonly<Record<string, T>>): Pair<T>[] =>
  namesOf(recorded, found).map(
    (name) => ({ name, recorded: ownValue(recorded, name), found: ownValue(found, name) }) as Pair<T>,
  );

function compareCapability({ name, recorded, found }: Pair<Capability>): LockDifference[] {
  const [of, shownName] = [{ capability: name }, safeText(name)];
  if (recorded === undefined) {
    const by = `${safeText(found.provider)} ${safeText(found.version)}`;
    return [{ ...of, place: "", kind: "new", found, text: `${shownName} is new, provided by ${by}` }];
  }
  if (found === undefined) {
    const text = `${shownName} is gone, ${safeText(recorded.provider)} provided it`;
    return [{ ...of, place: "", kind: "gone", recorded, text }];
  }
  const [from, to] = [recorded.provider, found.provider];
  const text = `${shownName} moved from ${safeText(from)} to ${safeText(to)}`;
  const moved: LockDifference = { ...of, place: "provider", kind: "changed", recorded: from, found: to, text };
  return [
    ...(from === to ? [] : [moved]),
    ...changesIn(["version"], recorded.version, found.version).map((change) => differenceIn(of, name, change)),
    ...changesIn(["chosen"], recorded.chosen, found.chosen).map((change) => differenceIn(of, name, change)),
  ];
}

const versionOf = ({ version }: Plugin) => (version === null ? "none" : safeText(version));

/** What taking a plugin out does to its collections (RFC 18 rule 17). */
function lostWith({ manifest }: Plugin): string {
  const schema: unknown = ownValue(manifest, "schema");
  return Array.isArray(schema) && schema.length > 0 && schema.every((entry) => typeof entry === "string")
    ? `. Its collections go with it, and their records stay in the database: ${schema.map(safeText).join(", ")}`
    : "";
}

function comparePlugin({ name, recorded, found }: Pair<Plugin>): LockDifference[] {
  const [of, shownName] = [{ plugin: name }, safeText(name)];
  if (recorded === undefined) {
    return [{ ...of, place: "", kind: "new", found, text: `${shownName} is new, version ${versionOf(found)}` }];
  }
  if (found === undefined) {
    const text = `${shownName} is gone, version ${versionOf(recorded)}${lostWith(recorded)}`;
    return [{ ...of, place: "", kind: "gone", recorded, text }];
  }
  const [was, is] = [recorded.version, found.version];
  const shownVersion = (version: string | null, other: unknown) => (version === null ? "none" : shown(version, other));
  const said = `was ${shownVersion(was, is)}, is ${shownVersion(is, was)}`;
  const newVersion: Change = { place: ["version"], kind: "changed", recorded: was, found: is, said };
  return [...(was === is ? [] : [newVersion]), ...changesIn([], recorded.manifest, found.manifest)].map((change) =>
    differenceIn(of, name, change),
  );
}

/** Both were read from JSON, so that only what they hold counts (rule 22). No difference: an empty list. */
export function compareLocks(recorded: LockFile, found: LockFile): LockDifference[] {
  return [
    ...inPairs(recorded.capabilities, found.capabilities).flatMap(compareCapability),
    ...inPairs(recorded.plugins, found.plugins).flatMap(comparePlugin),
  ];
}
