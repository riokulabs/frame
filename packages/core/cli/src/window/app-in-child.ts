// The process of the app in development, which the window starts (RFC 54 rules 2, 3 and 5). It writes its events to the
// pipe with the number 3.
import { Socket } from "node:net";
import { runApp } from "@unpublished/runtime";
import { fixOf } from "../answer.ts";
import { endAsOrphan } from "../orphan.ts";

const [, , folder = ""] = process.argv;
const events = new Socket({ fd: 3, readable: true, writable: true });
// Each write hears of its own error. Without this, the first one would end the app.
events.on("error", () => {});
// Nothing comes over it. It ends when the window has closed it, or was killed. `runApp` listens for the signal already.
events.once("close", () => process.emit("SIGTERM", "SIGTERM")).resume();
endAsOrphan();
await runApp(folder, { fixOf, events });
