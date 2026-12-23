// Every text in a value from outside, so that somebody can look for a secret before it is shown (RFC 11 rule 44).

/** What JSON.stringify would call or read, which can fail. */
function given(read: () => unknown): unknown {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** What stands in an object: its keys, its values, and with `runs` what it turns into when it is shown. */
function inside(object: object, runs: boolean): unknown[] {
  const keys = given(() => Reflect.ownKeys(object)) as (string | symbol)[] | undefined;
  const values = (keys ?? []).map((key) =>
    given(() => {
      const property = Object.getOwnPropertyDescriptor(object, key);
      // JSON.stringify runs a getter only if its entry can be listed.
      return runs && property?.get !== undefined && property.enumerable === true
        ? Reflect.get(object, key)
        : property?.value;
    }),
  );
  const toJSON = runs ? given(() => Reflect.get(object, "toJSON")) : undefined;
  const asJson = typeof toJSON === "function" ? [given(() => toJSON.call(object, ""))] : [];
  // The text of new String("a"). Anything else throws here.
  const single = given(() => String.prototype.valueOf.call(object));
  return [...(keys ?? []), ...values, ...asJson, single];
}

/** A getter can give a new object each time, without an end. */
const mostValues = 100_000;

/**
 * Whether `fits` says yes to a text in it, also to one after a value that JSON cannot write, or in a symbol. A number
 * counts as its text. With too many values to look at all of them, the answer is yes.
 * `runs` says whether getters and `toJSON` are run, as JSON.stringify does.
 */
export function someText(
  value: unknown,
  fits: (text: string) => boolean,
  { runs }: { readonly runs: boolean } = { runs: true },
): boolean {
  const seen = new Set<unknown>();
  const open = [value];
  for (let count = 0; open.length > 0; count += 1) {
    const next = open.pop();
    if (count > mostValues) {
      return true;
    }
    if ((typeof next === "object" && next !== null) || typeof next === "function") {
      if (!seen.has(next)) {
        seen.add(next);
        for (const one of inside(next, runs)) {
          open.push(one);
        }
      }
    } else if (next !== undefined && next !== null && typeof next !== "boolean" && fits(String(next))) {
      return true;
    }
  }
  return false;
}
