import assert from "node:assert/strict";
import { test } from "node:test";
import { columnNames, type Field } from "@unpublished/schema";
import { systemColumns } from "../../src/names/names.ts";
import { customer, problemsIn } from "../support/schema-folders.ts";

const columnsOf = (name: string, type: string) => columnNames({ name, type } as Field);

test("RFC 13 rule 61: no field can have a name that gives a column of the framework", async () => {
  const refused: string[] = [];
  for (const column of systemColumns) {
    // One type for each ending that a column of a field can have.
    for (const type of ["string", "relation", "money", "period", "zonedDatetime"]) {
      for (const ending of columnsOf("", type).filter((text) => column.endsWith(text))) {
        const name = column
          .slice(0, column.length - ending.length)
          .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
        assert.ok(columnsOf(name, type).includes(column), `${name} gives ${column}`);
        const fields = [{ ...customer.fields[0], name }];
        const problems = await problemsIn({ "schema/a.json": JSON.stringify({ ...customer, fields }) });
        assert.deepEqual(problems, [["schema.reserved_name", ["schema/a.json", "fields[0].name"]]], name);
        refused.push(name);
      }
    }
  }
  assert.deepEqual(refused, [
    ...["workspaceId", "workspace", "id", "version", "editVersion"],
    ...["createdAt", "createdBy", "updatedAt", "updatedBy"],
  ]);
});

test("RFC 13 rule 18: no field can be called restricted or moreHidden, which name fields that an answer does not have whole", async () => {
  for (const name of ["restricted", "moreHidden"]) {
    const fields = [{ ...customer.fields[0], name }];
    const problems = await problemsIn({ "schema/a.json": JSON.stringify({ ...customer, fields }) });
    assert.deepEqual(problems, [["schema.reserved_name", ["schema/a.json", "fields[0].name"]]]);
  }
});
