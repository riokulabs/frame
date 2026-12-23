import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const { model, actions, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));
for (const { name } of model.collections) {
  const own = actions.catalog.filter((action) => action.name.startsWith(`${name}.`));
  console.log(`${name}: ${own.map((action) => action.name.slice(name.length + 1)).join(", ")}`);
}
process.exit(0);
