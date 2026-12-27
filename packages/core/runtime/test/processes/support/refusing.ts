// Two real processes behind one port. One stops and refuses a connection while the other one is busy, and ends before that one
// is free. It writes what each request hears.
import cluster from "node:cluster";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { closingWhatIsLeft } from "../../../src/processes/handed-over.ts";

const compute = (ms: number) => {
  for (const end = performance.now() + ms; performance.now() < end; ) {}
};

if (cluster.isPrimary) {
  const [stopping, busy] = [1, 2].map(() => closingWhatIsLeft(cluster.fork()));
  const [[, address]] = await Promise.all([
    once(cluster, "listening"),
    ...[stopping, busy].map((one) => one && once(one, "listening")),
  ]);
  const ask = () =>
    new Promise<string>((resolve) => {
      const asking = get({ port: address.port, agent: false, timeout: 3_000 }, (answer) => {
        answer.setEncoding("utf8").once("data", resolve);
      });
      asking
        .on("timeout", () => asking.destroy(new Error("nobody answers")))
        .on("error", ({ message }) => resolve(message));
    });
  stopping?.send("stop");
  busy?.send("compute");
  await pause(30);
  const meanwhile = await Promise.all([1, 2, 3, 4].map(ask));
  process.stdout.write(JSON.stringify([...meanwhile, await ask()]));
  process.exit();
} else {
  const server = createServer((_, answer) => answer.end("answered")).listen(0);
  process.on("message", (message) => {
    if (message === "compute") {
      compute(800);
      return;
    }
    compute(150);
    server.close();
    setTimeout(() => process.exit(), 60);
  });
}
