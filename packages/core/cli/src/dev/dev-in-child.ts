// The process of an app that `dev` starts. Over the pipe with the number 3, it hears the link and later that it may listen,
// and says that it is ready (RFC 55 rules 22 and 25, RFC 54 rules 2, 3 and 5).
import { Socket } from "node:net";
import { createInterface } from "node:readline";
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import { endAsOrphan } from "../orphan.ts";
import { closeDebugger } from "./debugger.ts";
import { Words } from "./words-of-dev.ts";

const [, , folder = ""] = process.argv;
const events = new Socket({ fd: 3, readable: true, writable: true });
// Each write hears of its own error. Without this, the first one would end the app.
events.on("error", () => {});
let openAgain: (() => void) | undefined;
/** What `dev` says about the debugger comes at any time, and everything else in its order. */
const heard = new Words(createInterface({ input: events }), (word) => {
  if (word === "close") {
    openAgain = closeDebugger();
    tell("dev.debugger_closed");
  } else {
    openAgain?.();
    openAgain = undefined;
  }
});
const tell = (event: string) => events.write(`${JSON.stringify({ event })}\n`);

/** With these, the system says that somebody else has the port, the file or the lock. */
const taken: ReadonlySet<string> = new Set(["EADDRINUSE", "EEXIST", "EBUSY", "EAGAIN", "EWOULDBLOCK"]);
/**
 * Whether a plugin can miss something that the old app has. One that says so itself may hide the reason. An error that nobody
 * caught is a mistake of the code, unless the system names the reason. After it, a plugin can be cut off, so the first counts.
 */
function wantsPlace(codes: readonly string[], uncaught: readonly string[]): boolean {
  const first = codes.find((code) => code === "plugin.start_failed" || code === "app.uncaught_error");
  return first === "plugin.start_failed" || (first !== undefined && uncaught.some((code) => taken.has(code)));
}

/** From then on the old app goes, whatever comes. So this one has to say itself why it ends. */
let isReady = false;

endAsOrphan();
const first = await heard.next();
if (first === undefined) {
  process.exit(0); // `dev` has ended meanwhile.
}
const { link, isBesideAnother } = first as { link: { link: string; cookie: string }; isBesideAnother: boolean };
/** First that it may listen, and then that it may take jobs. */
async function nextWord(): Promise<void> {
  if ((await heard.next()) === undefined) {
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
      isReady = true;
      tell("dev.ready");
      return nextWord();
    },
    mayWork: nextWord,
    failed(codes, uncaught) {
      const isLackOfPlace = isBesideAnother && !isReady && wantsPlace(codes, uncaught);
      if (isLackOfPlace) {
        tell("dev.needs_place");
      }
      return isLackOfPlace; // It is tried once more, alone, and says then what is wrong.
    },
  },
});
