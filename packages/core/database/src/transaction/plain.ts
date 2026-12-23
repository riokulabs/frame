// A copy of a statement as plain data (RFC 16 rule 67), so that nothing changes between the check and the text.

/** Reads each part once. What Kysely would read and the check would not see, such as a hidden part, is left out. */
export function plain(node: unknown): unknown {
  if (Array.isArray(node)) {
    return Array.from(node, plain);
  }
  if (typeof node !== "object" || node === null) {
    return node;
  }
  const entries = node as Readonly<Record<string, unknown>>;
  const { kind } = entries;
  const copy: Record<string, unknown> = Object.create(null);
  copy.kind = plain(kind);
  for (const key in entries) {
    if (key !== "kind") {
      const content = entries[key];
      // What is in a value is not looked at: it may look like a part of a statement.
      const isValue = kind === "ValueNode" && key === "value";
      const isList = kind === "PrimitiveValueListNode" && Array.isArray(content);
      copy[key] = isValue ? content : isList ? Array.from(content) : plain(content);
    }
  }
  return copy;
}
