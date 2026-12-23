import { loadApp, startApp } from "@unpublished/kernel";
import { printProblems } from "./print-problems.ts";

const loaded = await loadApp(import.meta.dirname);
if (!loaded.ok) {
  printProblems(loaded.problems);
  process.exit(1);
}

const run = startApp(loaded.app);
if (await run.running) {
  console.log("The app is running.");
}
run.stop();
const problems = await run.ended;
printProblems(problems);
process.exit(problems.length === 0 ? 0 : 1);
