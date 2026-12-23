import { lockApp } from "@unpublished/kernel";
import { printProblems } from "./print-problems.ts";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
  for (const { text } of outcome.differences) {
    console.log(text);
  }
} else {
  printProblems(outcome.problems);
  process.exit(1);
}
