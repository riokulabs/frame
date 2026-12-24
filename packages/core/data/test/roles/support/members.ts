// Members with their roles, and a way to change them in an action of its own.
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Asker } from "@unpublished/access";
import { openDatabase, stored } from "@unpublished/database";
import { changeRoleWith, type RoleChange, type RoleChangeAnswer } from "../../../src/roles/roles.ts";
import type { Save } from "../../../src/save/save.ts";
import { access, acme, begun, idOf, model } from "../../save/support/desk.ts";
import { everythingIn } from "../../save/support/everything.ts";
import { databaseFor } from "../../support/database.ts";

export const [ana, ben, kim] = [idOf(1), idOf(2), idOf(3)];
export const asks = (member: string): Asker => ({ kind: "member", member });
export const change = changeRoleWith(access.missingFor);
export type Wanted = readonly [by: string, kind: RoleChange["kind"], role: string, member: string];
export type Given = readonly [id: string, roles: readonly string[], state?: string];

export const done = { ok: true, changed: true };
export const same = { ok: true, changed: false };
export const no = (code: string, more: object = {}) => ({ ok: false, code, ...more });

class Refused extends Error {
  readonly answer: RoleChangeAnswer;
  constructor(answer: RoleChangeAnswer) {
    super("refused");
    this.answer = answer;
  }
}

/** Two connections in each of two pools, so three actions can be open at once. */
export async function desk(t: TestContext, ...members: readonly Given[]) {
  const { database, tables, options } = await databaseFor(t, model);
  const other = await openDatabase(options);
  t.after(() => other.close(AbortSignal.timeout(2000)));
  const at = stored("datetime", "2026-01-01T00:00:00Z");
  const add = (workspace: string, given: readonly Given[]) =>
    database.transaction(workspace, async ({ build, run, workspaceId: workspace_id }) => {
      for (const [id, roles, state = "active"] of given) {
        const row = { workspace_id, id, version: 1, edit_version: 1, kind: "person", user_id: null, state };
        await run(build.insertInto("sys_member").values({ ...row, created_at: at, updated_at: at }));
        for (const role of roles) {
          const one = { workspace_id, member_id: id, role, given_at: at };
          await run(build.insertInto("sys_member_role").values(one));
        }
      }
    });
  await add(acme, members);
  let commits = 0;
  /** `inside` runs after the change, in the same transaction. */
  const inAction = async <T>(on: typeof database, by: string, name: string, work: (save: Save) => Promise<T>) => {
    commits += 1;
    const head = { id: idOf(9000 + commits), action: name, member: by };
    return on.transaction(acme, async (session) => {
      const { save } = begun(session, tables, { head, part: { name, by: asks(by) } });
      const answer = await work(save);
      await save.end([]);
      return answer;
    });
  };
  const act = (
    [by, kind, role, member]: Wanted,
    { on = database, inside = async () => {} }: { on?: typeof database; inside?: () => Promise<void> } = {},
  ): Promise<RoleChangeAnswer> =>
    inAction(on, by, `core.role.${kind}`, async (save) => {
      const answer = await change(save, { kind, member, role, by: asks(by) });
      await inside();
      if (!answer.ok) {
        throw new Refused(answer);
      }
      return answer;
    }).catch((error: unknown) => (error instanceof Refused ? error.answer : Promise.reject(error)));
  const rolesOf = (member: string) =>
    database.read(acme, async ({ build, rows }) => {
      const own = build.selectFrom("sys_member_role").select("role").where("workspace_id", "=", acme);
      const found = await rows(own.where("member_id", "=", member).orderBy("role"), { role: "text" });
      return found.map(({ role }) => role);
    });
  const everything = () => everythingIn(database, tables);
  return { database, other, tables, add, act, inAction, rolesOf, everything };
}

/** Whether it is still waiting after a time in which nothing else would. */
export const isWaiting = (call: Promise<unknown>) => Promise.race([call.then(() => false), sleep(250, true)]);

export const ref = (name: string) => ({ owner: "app", id: `fld_${name}` });
