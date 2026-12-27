// Which steps of contracting still make sense beside later migrations (RFC 19 rules 59 and 60).
import type { Table } from "../tables/tables.ts";
import type { Step } from "./steps.ts";

export interface SortedSteps {
  readonly kept: readonly Step[];
  /** The rules that a later migration takes back, and what only looks or fills for them. */
  readonly leftOut: readonly Step[];
}

/** `later` has the tables of each later migration that has begun to expand. */
export function stepsThatHold(steps: readonly Step[], later: readonly (readonly Table[])[]): SortedSteps {
  const gone = new Set(steps.filter((step) => !later.every((tables) => holdsIn(tables, step))).map(({ name }) => name));
  const isLeftOut = ({ name }: Step) => gone.has(name) || gone.has(ruleOf(name) ?? "");
  return { kept: steps.filter((step) => !isLeftOut(step)), leftOut: steps.filter(isLeftOut) };
}

/** Whether what the step does is also so in these tables. */
function holdsIn(tables: readonly Table[], step: Step): boolean {
  if (step.kind !== "sql" || step.about === undefined) {
    return true;
  }
  const { about } = step;
  const table = tables.find(({ name }) => name === about.table.name);
  switch (about.does) {
    case "require":
      return table?.columns.some(({ name, required }) => name === about.name && required) === true;
    case "add-foreign-key":
      return hasKeyLike(table, about.key);
    case "add-index":
      // An ordinary one harms nobody, and the old one that it replaces can only go once it is there.
      return about.key.kind !== "uq" || hasKeyLike(table, about.key);
    case "drop-index":
      return !hasKeyLike(table, about.key);
    default:
      return true;
  }
}

const hasKeyLike = (table: Table | undefined, { name, kind }: Table["keys"][number]) =>
  table?.keys.some((key) => key.name === name && key.kind === kind) === true;

const rules: Readonly<Record<string, string>> = {
  fill: "require",
  "find-empty": "require",
  "find-repeated": "add-index",
  "find-broken": "add-foreign-key",
};
/** The name of the step that makes the rule binding for which this one looks or fills. */
function ruleOf(name: string): string | undefined {
  const [does = "", place] = name.split(" ");
  const rule = rules[does];
  return rule && `${rule} ${place}`;
}
