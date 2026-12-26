// The order in which the records of one deletion leave their tables (RFC 25 rule 20). It needs no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { orderOf } from "../../src/delete/order.ts";

const relation = (name: string, required: boolean) =>
  ({ owner: "app", id: `fld_${name}`, name, type: "relation", required }) as unknown as Field;
const [near, far, must] = [relation("near", false), relation("far", false), relation("must", true)];
const [box, item] = ["box", "item"].map((name) => ({ name }) as Collection) as [Collection, Collection];
const record = (id: string, links: readonly (readonly [Field, string | null])[], collection = box) => ({
  ...{ collection, id, values: new Map(links) },
});

test("S-049.3: no record leaves while another one points to it, and in a circle a link that may be empty goes first", () => {
  const cases: readonly {
    readonly what: string;
    readonly records: Parameters<typeof orderOf>[0];
    readonly loosened: unknown;
    readonly steps: unknown;
  }[] = [
    {
      what: "alone, pointing to itself and to one that stays",
      records: [
        record("a", [
          [must, "a"],
          [near, "z"],
        ]),
      ],
      ...{ loosened: [], steps: [["a"]] },
    },
    {
      what: "a chain, and two that point to the same one",
      records: [
        record("a", []),
        record("b", [[must, "a"]]),
        record("c", [[must, "b"]]),
        record("d", [[near, "a"]], item),
      ],
      ...{ loosened: [], steps: [["c", "d"], ["b"], ["a"]] },
    },
    {
      what: "a circle over two collections, with one more behind it",
      records: [record("a", [[near, "b"]]), record("b", [[must, "a"]], item), record("c", [[must, "b"]])],
      ...{ loosened: [["a", "near", null]], steps: [["c"], ["b"], ["a"]] },
    },
    {
      what: "in a circle in which no link may be empty, one record points to itself",
      records: [record("a", [[must, "b"]]), record("b", [[must, "a"]])],
      ...{ loosened: [["a", "must", "a"]], steps: [["b"], ["a"]] },
    },
    {
      what: "a link that leads out of the circle stays, also if it may be empty",
      records: [
        record("a", [[must, "b"]]),
        record("b", [
          [near, "a"],
          [far, "c"],
        ]),
        record("c", []),
      ],
      ...{ loosened: [["b", "near", null]], steps: [["a"], ["b"], ["c"]] },
    },
  ];
  for (const { what, records, loosened, steps } of cases) {
    const order = orderOf(records);
    assert.deepEqual(
      order.steps.map((step) => step.map(({ id }) => id)),
      steps,
      what,
    );
    assert.deepEqual(
      order.loosened.map(({ id, field, value }) => [id, field.name, value]),
      loosened,
      what,
    );
  }
});
