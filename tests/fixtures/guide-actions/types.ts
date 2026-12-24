import { inWords } from "@unpublished/kernel";
import { writeTypes } from "@unpublished/runtime";

const outcome = await writeTypes(import.meta.dirname);
if (!outcome.ok) {
  process.stderr.write(outcome.problems.map(inWords).join(""));
  process.exit(1);
}
console.log(outcome.value.written ? "The types are new." : "The types were up to date.");
