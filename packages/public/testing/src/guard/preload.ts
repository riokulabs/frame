// The first that runs in a process of `start.ts`, before the file it is about.
import { channel } from "node:diagnostics_channel";
import { writeSync } from "node:fs";
import { chosenSetup } from "../app/app.ts";
import { skipFlush } from "./flush.ts";
import { closeNetwork, hearOutsideCalls, type OutsideCall, placeOf } from "./network.ts";

/** At once, so it is there also when the process ends right after. On a line of its own, whatever a plugin wrote before. */
const tell = (call: OutsideCall) => writeSync(3, `\n${JSON.stringify(call)}\n`);

// Node.js says here what `--permission` refuses, also when the plugin catches the error.
for (const [name, what] of [
  ["child", "program"],
  ["worker", "worker"],
] as const) {
  channel(`node:permission-model:${name}`).subscribe(function heard() {
    const place = placeOf(heard);
    // Asking what is permitted is no try.
    if (!/^\s*at (?:\w+\.)?has \(node:internal\/process\/permission/m.test(place)) {
      tell({ what, place });
    }
  });
}
await skipFlush();
closeNetwork(chosenSetup(process.env));
hearOutsideCalls(tell);
