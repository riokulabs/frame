import { DatabaseError, expand } from "@unpublished/database";
import { inWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}
const { database, history } = prepared.value;
if (database === undefined) {
  console.log("This app has no collection, so it needs no database.");
  process.exit(0);
}
try {
  const expanded = await expand({ database, history });
  if (!expanded.ok) {
    process.stderr.write(expanded.problems.map(inWords).join(""));
    process.exit(1);
  }
  console.log(expanded.done.length === 0 ? "The database has everything already." : "The database is ready.");
  process.exit(0);
} catch (error) {
  if (!(error instanceof DatabaseError)) {
    throw error;
  }
  process.stderr.write(`error ${error.code}\n  The database cannot be used. Check the settings of its address.\n`);
  process.exit(1);
}
