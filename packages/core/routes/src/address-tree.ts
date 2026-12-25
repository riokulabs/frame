// Finds what belongs to an address that somebody asked for.
import type { AddressPart } from "./address.ts";

export interface AddressTree<Value> {
  readonly words: Map<string, AddressTree<Value>>;
  placeholder?: AddressTree<Value>;
  value?: Value;
}
export const emptyTree = <Value>(): AddressTree<Value> => ({ words: new Map() });

/** Where the value for this address stands. The way to it is made if it is not there. */
export function nodeAt<Value>(root: AddressTree<Value>, parts: readonly AddressPart[]): AddressTree<Value> {
  let node = root;
  for (const part of parts) {
    if ("word" in part) {
      const next = node.words.get(part.word) ?? emptyTree<Value>();
      node.words.set(part.word, next);
      node = next;
    } else {
      node.placeholder ??= emptyTree<Value>();
      node = node.placeholder;
    }
  }
  return node;
}

/** From left to right, a word comes before a placeholder. If nothing fits behind the word, the placeholder is tried. */
export function fittingIn<Value>(node: AddressTree<Value>, path: readonly string[], index = 0): Value | undefined {
  const part = path[index];
  if (part === undefined) {
    return node.value;
  }
  const word = node.words.get(part);
  const found = word && fittingIn(word, path, index + 1);
  return found ?? (node.placeholder && fittingIn(node.placeholder, path, index + 1));
}

/** The parts of the path that stand for placeholders, by their names. */
export const placeholdersIn = (parts: readonly AddressPart[], path: readonly string[]): ReadonlyMap<string, string> =>
  new Map(
    parts.flatMap((part, index) => {
      const text = path[index];
      return "placeholder" in part && text !== undefined ? [[part.placeholder, text] as const] : [];
    }),
  );
