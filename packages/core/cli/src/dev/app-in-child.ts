// The process of an app that `dev` starts. Over the pipe with the number 3, it hears the link and later that it may listen,
// and says that it is ready (RFC 55 rules 22 and 25, RFC 54 rules 2, 3 and 5).
import { Socket } from "node:net";
import { createInterface } from "node:readline";
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import { endAsOrphan } from "../orphan.ts";

const [, , folder = ""] = process.argv;
const events = new Socket({ fd: 3, readable: true, writable: true });
// Each write hears of its own error. Without this, the first one would end the app.
events.on("error", () => {});
const heard = createInterface({ input: events })[Symbol.asyncIterator]();
const tell = (event: string) => events.write(`${JSON.stringify({ event })}\n`);

/** What a plugin gives that wants a port or a file for itself, whether it waits for that or not. */
const wantsPlace: ReadonlySet<string> = new Set(["plugin.start_failed", "app.uncaught_error"]);

endAsOrphan();
const first = await heard.next();
if (first.done) {
  process.exit(0); // `dev` has ended meanwhile.
}
const { link, isBesideAnother } = JSON.parse(first.value);
/** First that it may listen, and then that it may take jobs. */
async function nextWord(): Promise<void> {
  if ((await heard.next()).done) {
    await new Promise(() => {}); // The stop comes.
  }
}
// It ends when `dev` has closed it, or was killed. `runApp` listens for the signal already.
events.once("close", () => process.emit("SIGTERM", "SIGTERM"));
await runApp(folder, {
  ...{ fixOf, events },
  follows: {
    link,
    waits: () => tell("dev.waits"),
    closed: () => tell("dev.closed"),
    mayListen() {
      tell("dev.ready");
      return nextWord();
    },
    mayWork: nextWord,
    failed(codes) {
      const isLackOfPlace = isBesideAnother && codes.some((code) => wantsPlace.has(code));
      if (isLackOfPlace) {
        tell("dev.needs_place");
      }
      return isLackOfPlace; // It is tried once more, alone, and says then what is wrong.
    },
  },
});
