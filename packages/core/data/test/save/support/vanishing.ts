// A process of its own that changes a ticket, and is gone when all of it was sent and nothing was saved yet.
import { type DatabaseOptions, openDatabase, tablesOf } from "@unpublished/database";
import { acme, begun, idOf, member, model } from "./desk.ts";

const { password, ...rest } = JSON.parse(process.env["TEST_OPTIONS"] ?? "");
const options: DatabaseOptions = { ...rest, max: 1, password: { reveal: () => password } };
const built = tablesOf(options.engine, model);
if (!built.ok) {
  throw new Error("The tables of the model are wrong.");
}
const { tables } = built;
const database = await openDatabase(options);
await database.transaction(acme, async (session) => {
  const { save, data } = begun(session, tables, {
    ...{ bearers: [member("editor")], head: { id: idOf(990), action: "ticket.raise" }, part: { name: "ticket.raise" } },
  });
  await data("ticket").update(idOf(1), { title: "gone" }, { version: 1 });
  await save.end([{ name: "ticket.passed", record: idOf(1), part: 0 }]);
  process.stdout.write("sent");
  process.exit(0);
});
