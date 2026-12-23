import { prepareApp } from "@unpublished/runtime";
import { printProblems } from "./print-problems.ts";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  printProblems(prepared.problems);
  process.exit(1);
}

const { model, actions, warnings } = prepared.value;
printProblems(warnings);
for (const { name } of model.collections) {
  const own = actions.catalog.filter((action) => action.name.startsWith(`${name}.`));
  console.log(`${name}: ${own.map((action) => action.name.slice(name.length + 1)).join(", ")}`);
}
process.exit(0);
