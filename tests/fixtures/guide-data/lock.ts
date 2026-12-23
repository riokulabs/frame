import { lockApp } from "@unpublished/kernel";
import { printProblems } from "./print-problems.ts";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
} else {
  printProblems(outcome.problems);
  process.exit(1);
}
