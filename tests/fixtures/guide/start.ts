import { inWords, startApp } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const run = startApp(prepared.value.app);
if (await run.running) {
  console.log("The app is running.");
}
run.stop();
const problems = await run.ended;
process.stderr.write(problems.map(inWords).join(""));
process.exit(problems.length === 0 ? 0 : 1);
