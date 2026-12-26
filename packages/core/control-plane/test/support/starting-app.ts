// One process of an app that starts: it makes sure of the workspace of the app when the test says so.
import { type DatabaseOptions, openDirectory } from "@unpublished/database";
import { makeDefaultWorkspace } from "../../src/default-workspace.ts";
import { noTimes } from "./no-schedules.ts";

const { engine, host, port, user, password } = JSON.parse(process.env.TEST_DATABASE ?? "{}");

let start: (() => Promise<string | undefined>) | undefined;
process.on("message", async (message: { readonly open: string } | "start") => {
  try {
    if (message === "start") {
      process.send?.({ id: await start?.() });
      return;
    }
    const options: DatabaseOptions = {
      ...{ engine, host, port, user, tls: false, name: message.open, password: { reveal: () => password } },
      max: 1,
    };
    const directory = await openDirectory(options);
    start = () => makeDefaultWorkspace(directory, "one", noTimes).finally(directory.close);
    process.send?.("open");
  } catch (error) {
    process.send?.({ error: String(error) });
  }
});
