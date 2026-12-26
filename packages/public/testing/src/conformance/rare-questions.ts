// What is asked about a field that was saved with rare values (RFC 33 rule 32).
import { type Collection, comparedIn, type Field, operatorsOf } from "@unpublished/schema";

type Compared = ReturnType<typeof comparedIn>[number];

/** The largest page that a question may ask for. More records than that are never saved for one field. */
export const wholeList = 200;
/** They look anywhere in a text, so a question needs something beside them that narrows the list. */
const anywhere: readonly string[] = ["contains", "icontains"];

const isPartOf = ({ part }: Compared, { owner, id }: Field) => {
  const field = "currencyOf" in part ? part.currencyOf : part;
  return "owner" in field && field.owner === owner && field.id === id;
};

/** Those with which this part of the field is compared. Nobody gives a number or a state, so theirs are the ones that are there. */
function valuesFor({ type, shape }: Compared, saved: readonly unknown[]): readonly unknown[] {
  if ("states" in shape) {
    return shape.states.map(({ name }) => name);
  }
  const values = saved.filter((value) => value !== null);
  switch (type) {
    case "number":
      return [1, 2, 3];
    case "currency":
      return [...new Set(values.map((value) => (value as { readonly currency: string }).currency))];
    default:
      return values;
  }
}

/** Each comparison that there is for the type, with each value. `ids` are those of the records that were saved. */
export function comparisonsFor(
  collection: Collection,
  field: Field,
  saved: readonly unknown[],
  ids: readonly string[],
): readonly object[] {
  return comparedIn(collection)
    .filter((compared) => isPartOf(compared, field))
    .flatMap((compared) => {
      const values = valuesFor(compared, saved);
      return operatorsOf(compared).flatMap((op): object[] => {
        const comparison = { field: compared.name, op };
        if (op === "isEmpty") {
          return [comparison, { not: comparison }];
        }
        if (op === "in") {
          return [...values.map((value) => ({ ...comparison, value: [value] })), { ...comparison, value: values }];
        }
        return values.map((value) => {
          const one = { ...comparison, value };
          return anywhere.includes(op) ? { and: [{ field: "id", op: "in", value: ids }, one] } : one;
        });
      });
    });
}
