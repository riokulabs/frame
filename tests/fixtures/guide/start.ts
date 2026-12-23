import { inWords, loadApp, startApp } from "@unpublished/kernel";

const loaded = await loadApp(import.meta.dirname);
if (!loaded.ok) {
  process.stderr.write(loaded.problems.map(inWords).join(""));
  process.exit(1);
}

const run = startApp(loaded.app);
if (await run.running) {
  console.log("The app is running.");
}
run.stop();
const problems = await run.ended;
process.stderr.write(problems.map(inWords).join(""));
process.exit(problems.length === 0 ? 0 : 1);
