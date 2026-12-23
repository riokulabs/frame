// The second half of a `union`, `intersect` or `except` (RFC 16 rule 63).
import type { OperationNode, SelectQueryNode } from "kysely";
import { refuse } from "./refuse.ts";

/** Without brackets around the half, its order or limit would count for the whole. */
export function halfOf(expression: OperationNode): SelectQueryNode {
  const half = withoutBrackets(expression);
  const { orderBy, limit, offset, setOperations = [] } = half;
  if (half === expression && (orderBy ?? limit ?? offset ?? setOperations[0]) !== undefined) {
    refuse(
      'A second half of "union", "intersect" or "except" has an order, a limit, an offset or another of these three of ' +
        "its own, and that would count for the whole. Put this half into an inner query",
    );
  }
  return half;
}

const withoutBrackets = (node: OperationNode): SelectQueryNode =>
  node.kind === "ParensNode"
    ? withoutBrackets((node as OperationNode & { node: OperationNode }).node)
    : (node as SelectQueryNode);
