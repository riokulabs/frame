// Lists behind `in` get one of a few lengths, so that a page of 19 and one of 20 share a kept statement.
type Node = Readonly<Record<string, unknown>>;

/** With more, a text for each length costs less than all the values that come twice. */
const mostEven = 1024;
/** How many values a list with so many gets: 1, 2, 4 and so on. */
export const evenCount = (count: number): number =>
  count === 0 || count > mostEven ? count : 2 ** Math.ceil(Math.log2(count));

/**
 * The right side of a comparison. Behind `in` and `not in`, the last value is repeated until there are 1, 2, 4 and so on.
 * A value that comes twice changes nothing there.
 */
export function evenList(operator: unknown, right: unknown): unknown {
  const { operator: name } = (operator ?? {}) as { operator?: unknown };
  if ((name !== "in" && name !== "not in") || typeof right !== "object" || right === null) {
    return right;
  }
  const { kind, values } = right as Node;
  if (!Array.isArray(values)) {
    return right;
  }
  const last: unknown = values.at(-1);
  const isNode = kind === "ValueListNode" && (last as Node | undefined)?.["kind"] === "ValueNode";
  const missing = 2 ** Math.ceil(Math.log2(values.length)) - values.length;
  if (!(isNode || kind === "PrimitiveValueListNode") || missing === 0) {
    return right;
  }
  // Each a node of its own: another list with this form has other values in these places.
  const more = Array.from({ length: missing }, () => (isNode ? { ...(last as Node) } : last));
  return { ...right, values: [...values, ...more] };
}

/** Does this in the whole of a tree that `plain` copied. */
export function makeListsEven(tree: unknown): void {
  if (typeof tree !== "object" || tree === null) {
    return;
  }
  const node = tree as Record<string, unknown>;
  if (node["kind"] === "BinaryOperationNode") {
    node["rightOperand"] = evenList(node["operator"], node["rightOperand"]);
  }
  if (node["kind"] !== "ValueNode" && node["kind"] !== "PrimitiveValueListNode") {
    Object.values(node).forEach(makeListsEven);
  }
}
