// A process with a log on its standard output. What it finds out goes to the parent as a message.
import { setTimeout as pause } from "node:timers/promises";
import { makeLog } from "@unpublished/runtime";

const none = { action: new Set<string>(), job: new Set<string>(), plugin: new Set<string>() };
const log = makeLog({ release: "1", names: none });
const add = (count: number) => {
  for (let index = 0; index < count; index += 1) {
    log.add("action.output_cut", { error: { at: ["x".repeat(900)] } });
  }
};
let ticks = 0;
setInterval(() => {
  ticks += 1;
}, 1);

process.on("message", async (order: { add?: number; end?: true }) => {
  if (order.end) {
    const start = performance.now();
    await log.end();
    process.send?.({ endMs: performance.now() - start });
    process.exit(0);
  }
  add(order.add ?? 0);
  const before = ticks;
  await pause(50);
  process.send?.({ ...log.state(), hasGoneOn: ticks > before });
});
process.send?.("ready");
