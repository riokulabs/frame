// Loads the plugins of its first argument in a process of its own, for code that ends the process or fails outside of
// any promise. It writes the result as JSON.
import { loadPlugins } from "../../src/load/load-plugins.ts";

// A program may listen too. Then Node.js no longer turns a rejection into an uncaught exception.
process.on("unhandledRejection", () => {});

const events = ["uncaughtException", "unhandledRejection", "exit"];
const listeners = () => events.map((event) => process.listenerCount(event));

const before = listeners();
const result = await loadPlugins(JSON.parse(process.argv[2] ?? ""), () => false, Number(process.argv[3]));
const problems = result.ok ? [] : result.problems;
process.stdout.write(JSON.stringify({ problems, before, after: listeners() }));
