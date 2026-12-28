// Runs in a container beside our app: a second server of it, on which the owner of the company signs in. She ends a token, or
// takes the role of somebody.
import { Browser, password, startApp } from "./our-app.ts";
import { names, type Order, type Tokens } from "./world.ts";

const [, , , order] = process.argv;
const { endedId, leavesId }: Tokens = JSON.parse(process.env[names.tokens] ?? "{}");
const app = await startApp();
const olga = new Browser();
await olga.ask(app.link);
await olga.ask("/.auth/sign-in", { address: "olga@example.com", password });
if ((order as Order) === "end token") {
  await olga.ask("/w/acme/api/v1/core/token/stop", { token: endedId });
} else {
  await olga.ask("/w/acme/api/v1/core/role/take", { member: leavesId, role: "clerk" });
}
await app.stop();
