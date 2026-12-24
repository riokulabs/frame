// What differs between two lists whose entries have a key: options, states, fields and indexes.

interface ListDifference<T> {
  readonly added: readonly { readonly at: number; readonly value: T }[];
  readonly kept: readonly (readonly [T, T])[];
  readonly gone: readonly T[];
  readonly isMoved: boolean; // Whether those that stay stand in another order.
}

export function compareLists<T>(
  before: readonly T[],
  after: readonly T[],
  keyOf: (one: T) => string,
): ListDifference<T> {
  const old = new Map(before.map((one) => [keyOf(one), one]));
  const next = new Set(after.map(keyOf));
  const kept = after.flatMap((one) => {
    const was = old.get(keyOf(one));
    return was === undefined ? [] : [[was, one] as const];
  });
  const stayed = before.filter((one) => next.has(keyOf(one)));
  return {
    added: after.map((value, at) => ({ at, value })).filter(({ value }) => !old.has(keyOf(value))),
    kept,
    gone: before.filter((one) => !next.has(keyOf(one))),
    isMoved: kept.some(([was], index) => was !== stayed[index]),
  };
}
