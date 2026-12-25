#!/usr/bin/env node
// The first file of the program. Node.js reads a source map only for a file that it loads after this switch, so nothing else
// is loaded before it. It holds for installed packages too, and the framework is one.
process.setSourceMapsEnabled(true);
const { main } = await import("./main.ts");
// Not process.exit: it could cut off an answer that goes into a pipe.
process.exitCode = await main(process.argv.slice(2));

export {};
