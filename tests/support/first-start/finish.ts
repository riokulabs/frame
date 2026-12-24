import { finishMigration } from "@unpublished/database";
import { inWords } from "@unpublished/kernel";

const [slug = "change"] = process.argv.slice(2);
const finished = await finishMigration(import.meta.dirname, { slug });
if (!finished.ok) {
  process.stderr.write(finished.problems.map(inWords).join(""));
  process.exit(1);
}
console.log(`Finished: ${finished.file}`);
