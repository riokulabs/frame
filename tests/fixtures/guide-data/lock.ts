import { inWords, lockApp } from "@unpublished/kernel";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
} else {
  process.stderr.write(outcome.problems.map(inWords).join(""));
  process.exit(1);
}
