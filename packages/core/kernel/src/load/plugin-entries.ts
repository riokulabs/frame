// Reads what a plugin gives, whatever it holds. Nothing here throws, and only `entriesOf` can run a getter.

/** Stands for an entry whose getter throws. */
export const unreadable = Symbol("unreadable");

/** Reading what a plugin gives can run its code, in a getter or a proxy. That may not end the comparison. */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

/** Such as `{}`. No list and no instance of a class. */
export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = attempt<unknown>(() => Object.getPrototypeOf(value), unreadable);
  return prototype === Object.prototype || prototype === null;
}

/** The entries that count: its own, and none with the value undefined. */
export function entriesOf(value: unknown): Map<string, unknown> {
  if (!isPlainObject(value)) {
    return new Map();
  }
  const names = attempt(() => Object.keys(value), []);
  const entries = names.map((name) => [name, attempt<unknown>(() => value[name], unreadable)] as const);
  return new Map(entries.filter(([, entry]) => entry !== undefined));
}

/** One entry, also if it is hidden from a loop. `unreadable` for a getter that throws. */
export const ownEntry = (holder: object, name: string): unknown =>
  attempt<unknown>(() => (Object.hasOwn(holder, name) ? Reflect.get(holder, name) : undefined), unreadable);

/** An entry of its own, without running a getter. */
export const storedValue = (holder: object, name: string | number): unknown =>
  attempt<unknown>(() => Object.getOwnPropertyDescriptor(holder, name)?.value, undefined);

/** What stands in a list, or nothing for what is no list. */
export function storedList(list: unknown): unknown[] {
  if (!attempt(() => Array.isArray(list), false)) {
    return [];
  }
  const stored = list as readonly unknown[];
  return Array.from({ length: attempt(() => stored.length, 0) }, (_, index) => storedValue(stored, index));
}
