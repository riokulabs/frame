// Runs in a container beside the database of a trial: makes the tables, starts the app in development, signs Ana up with the
// role that it is given, and writes a token of hers. In production the app takes this token, and no mail has to be sent for it.
import { ask, run, signUp, startApp } from "./app-process.ts";

const [, , command = "", role = ""] = process.argv;
run(command, "migrate", "expand");
const app = startApp(command);
await signUp(command, app, { address: "ana@example.com", password: "a password for this trial alone", role });
const { secret } = await ask("/api/v1/core/token/create", { name: "trial", scope: "everything" });
await app.stop();
process.stdout.write(`token ${secret}\n`);
