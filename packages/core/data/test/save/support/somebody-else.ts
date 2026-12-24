import type { TestContext } from "node:test";
import { openDatabase } from "@unpublished/database";
import { acme } from "./desk.ts";

/** Changes a customer while an action runs. A call inside the function of another one needs a database of its own. */
export async function somebodyElse(t: TestContext, options: Parameters<typeof openDatabase>[0]) {
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  const remove = (id: string) =>
    elsewhere.transaction(acme, async ({ build, run }) => {
      await run(build.deleteFrom("customer").where("workspace_id", "=", acme).where("id", "=", id));
      const gone = build.updateTable("sys_record").set({ state: "deleted" });
      await run(gone.where("workspace_id", "=", acme).where("id", "=", id));
    });
  const move = (id: string, region: string) =>
    elsewhere.transaction(acme, ({ build, run }) =>
      run(build.updateTable("customer").set({ region }).where("workspace_id", "=", acme).where("id", "=", id)),
    );
  return { remove, move };
}
