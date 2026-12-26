// Where a problem stands, and what comes first (RFC 14 rule 28 and "Errors", RFC 20 rule 25).
import { type ActionCodeName, type ActionProblem, safeText, safeValue } from "@unpublished/contracts";

export interface Place {
  /** Such as "app: ticket.reply" or "actions/reply.ts: ticket.reply". */
  readonly head: string;
  /** Such as "input.body.max", or empty for the definition itself. */
  readonly path: string;
  /** Compared part by part. A number stands before a text. */
  readonly order: readonly (number | string)[];
}
export type Found = Omit<ActionProblem, "where"> & { readonly places: readonly [Place, ...Place[]] };

const word = /^[a-z][a-zA-Z0-9]*$/;
/** The form of the names of fields and actions. Whether a name is reserved is another question. */
export const isWord = (text: string): boolean => text.length <= 40 && word.test(text);

/** `name` is the one of the definition, or nothing if it has none that can be used. Then its place in `list` stands there. */
export function definitionPlace(
  author: { readonly owner: string; readonly package?: string; readonly places?: readonly string[] },
  index: number,
  name?: string,
  list = "actions",
): Place {
  const ofPackage = author.package === undefined ? "" : ` (${safeText(author.package)})`;
  const file = author.places?.[index];
  const from = file === undefined ? `${safeText(author.owner)}${ofPackage}` : safeText(file);
  const action = name === undefined ? `${list}[${index}]` : safeText(name);
  return { head: `${from}: ${action}`, path: "", order: [author.owner, index] };
}

/** `known` are the names that can stand there, in their order. */
export function inside(place: Place, name: string, known: readonly string[]): Place {
  const rank = known.indexOf(name);
  const dot = place.path === "" ? "" : ".";
  return {
    head: place.head,
    path: `${place.path}${isWord(name) ? `${dot}${name}` : `[${safeValue(name)}]`}`,
    order: [...place.order, rank === -1 ? name : rank],
  };
}

export const entryAt = ({ head, path, order }: Place, index: number): Place => ({
  head,
  path: `${path}[${index}]`,
  order: [...order, index],
});

/** In the order of the places. Of several problems at one place, only the first of the codes stays (rule 17). */
export function toProblems(found: readonly Found[]): ActionProblem[] {
  const ordered = found.toSorted(
    (a, b) => compare(a.places[0].order, b.places[0].order) || codes.indexOf(a.code) - codes.indexOf(b.code),
  );
  return ordered
    .filter(({ places: [{ order }] }, index) => {
      const before = ordered[index - 1];
      return before === undefined || compare(before.places[0].order, order) !== 0;
    })
    .map(({ places, code, actions, message, fix }) => ({
      ...{ code, actions, message, fix },
      where: places.map(({ head, path }) => (path === "" ? head : `${head}: ${path}`)),
    }));
}

/** In the order of the table under "Errors". */
const codes: readonly ActionCodeName[] = [
  ...(["action.invalid_definition", "action.wrong_owner", "action.unknown_collection"] as const),
  ...(["action.duplicate_name", "action.reserved_name", "action.unknown_write", "action.forbidden_write"] as const),
  ...(["action.write_not_allowed", "action.unknown_call", "action.forbidden_call", "action.invalid_event"] as const),
  "job.unknown",
  "job.invalid_schedule",
];

function compare(a: Place["order"], b: Place["order"]): number {
  for (const [index, part] of a.entries()) {
    const other = b[index];
    if (other === undefined) {
      return 1;
    }
    if (part !== other) {
      const isFirst = typeof part === typeof other ? part < other : typeof part === "number";
      return isFirst ? -1 : 1;
    }
  }
  return a.length - b.length;
}
