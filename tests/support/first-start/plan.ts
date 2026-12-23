import { planMigration } from "@unpublished/database";
import { inWords } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";

const read = await readModel(import.meta.dirname);
if (!read.ok) {
  process.stderr.write(read.problems.map(inWords).join(""));
  process.exit(1);
}
const { model, packages } = read.value;
const planned = await planMigration(import.meta.dirname, model, packages);
if (!planned.ok) {
  process.stderr.write(planned.problems.map(inWords).join(""));
  process.exit(1);
}
const count = planned.migration?.changes.length ?? 0;
console.log(
  count === 0 ? "Nothing changed, so there is no plan." : `Planned in migrations/next.json. Changes: ${count}`,
);
