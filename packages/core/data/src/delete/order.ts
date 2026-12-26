// The order in which records leave their tables, so that none goes while another one points to it (RFC 25 rule 20).
import type { Json } from "@unpublished/contracts";
import type { Collection, Field } from "@unpublished/schema";

export interface Leaving {
  readonly collection: Collection;
  readonly id: string;
  readonly values: ReadonlyMap<Field, Json>;
}
/** A link that is taken out of its row first. The trash has it all the same. */
export interface Loosened {
  readonly collection: Collection;
  readonly id: string;
  readonly field: Field;
  /** Empty, or the record itself if the field may not be empty. */
  readonly value: string | null;
}
export interface Order<One> {
  readonly loosened: readonly Loosened[];
  /** Of those in one step, none points to another one of the same step. */
  readonly steps: readonly (readonly One[])[];
}

interface Link {
  readonly from: string;
  readonly to: string;
  readonly field: Field;
}

export function orderOf<One extends Leaving>(records: readonly One[]): Order<One> {
  const left = new Map(records.map((one) => [one.id, one]));
  let links = records.flatMap((one) => linksOf(one, left));
  const loosened: Loosened[] = [];
  const steps: One[][] = [];
  while (left.size > 0) {
    const pointedAt = new Set(links.map(({ to }) => to));
    const free = [...left.values()].filter(({ id }) => !pointedAt.has(id));
    if (free.length > 0) {
      steps.push(free);
      for (const { id } of free) {
        left.delete(id);
      }
      links = links.filter(({ from }) => left.has(from));
    } else {
      const { link, ...one } = loosenedIn(circleIn(links), left);
      loosened.push(one);
      links = links.filter((other) => other !== link);
    }
  }
  return { loosened, steps };
}

/** Those to another record of the same deletion. A record that points to itself can leave. */
const linksOf = ({ id: from, values }: Leaving, all: ReadonlyMap<string, Leaving>): readonly Link[] =>
  [...values].flatMap(([field, to]) =>
    field.type === "relation" && typeof to === "string" && to !== from && all.has(to) ? [{ from, to, field }] : [],
  );

/** Something points to each record that is left, so whoever goes back from one to the next comes round. */
function circleIn(links: readonly Link[]): readonly Link[] {
  const way: Link[] = [];
  const places = new Map<string, number>();
  for (let link = links[0]; link !== undefined; ) {
    const known = places.get(link.to);
    if (known !== undefined) {
      return way.slice(known);
    }
    places.set(link.to, way.length);
    way.push(link);
    const { from } = link;
    link = links.find(({ to }) => to === from);
  }
  throw new TypeError("Records are left that nothing points to.");
}

function loosenedIn(circle: readonly Link[], all: ReadonlyMap<string, Leaving>): Loosened & { readonly link: Link } {
  const mayBeEmpty = ({ field }: Link) => "required" in field && !field.required;
  const own = ({ from, to }: Link) => all.get(from)?.collection === all.get(to)?.collection;
  const link = circle.find(mayBeEmpty) ?? circle.find(own);
  const one = link && all.get(link.from);
  if (link === undefined || one === undefined) {
    throw new TypeError("These records need each other, so none of them can be deleted first.");
  }
  return { link, collection: one.collection, id: one.id, field: link.field, value: mayBeEmpty(link) ? null : one.id };
}
