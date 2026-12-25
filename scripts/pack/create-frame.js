#!/usr/bin/env node
// `npm create @riokulabs/frame`: the command `create` of the package that the new app will have too.
const { main } = await import(new URL("./cli.js", import.meta.resolve("@riokulabs/frame")).href);
process.exitCode = await main(["create", ...process.argv.slice(2)]);
