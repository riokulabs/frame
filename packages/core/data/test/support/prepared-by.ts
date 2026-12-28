import assert from "node:assert/strict";
import { held, type Session } from "@unpublished/database";

/** For a test that watches `rows`: the statements of a prepared question go through it too, each built for its values. */
export const preparedBy =
  (rows: Session["rows"]): Session["prepared"] =>
  ({ given, make }) => {
    const madeFor = (values: typeof given) => make((read) => held(read(values)));
    const { about, statements } = madeFor(given);
    return {
      ...{ about, count: statements.length },
      rows: (index, values, shape) => rows(madeFor(values).statements[index] ?? assert.fail("No statement."), shape),
    };
  };
