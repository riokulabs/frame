// Tickets with texts, each with its row of folded forms, and a short way to list them and to go through all pages.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { fold } from "@unpublished/conditions";
import { type Session, tablesOf } from "@unpublished/database";
import { type Collection, coreMember, type Field, type Model } from "@unpublished/schema";
import { engine } from "../../support/database.ts";
import { acme, app, collection, desk, free, idOf, member, numbersOf, readsOf } from "./desk.ts";

const text = (name: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type: "string", max: 200, ...free, ...rest }) as Field;
const relation = (name: string, target: { owner: string; id: string }): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "relation", ...free, target },
  ...{ global: false, onDelete: "unlink" },
});
const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}` },
  collections: [
    collection(
      "ticket",
      [
        ...[text("subject"), text("code", { unique: true }), relation("customer", app("col_customer"))],
        ...[relation("backup", app("col_customer")), relation("keeper", { owner: "core", id: "col_member" })],
      ],
      [[{ field: app("fld_subject") }]],
    ),
    {
      ...collection("customer", [text("name", { required: true }), text("rank")]),
      pointedAtBy: [{ collection: app("col_ticket"), field: app("fld_customer") }],
    },
  ],
  core: [coreMember],
};
export const names = ["subject", "code", "customer", "backup", "keeper"];
const everything = [readsOf("ticket", names), readsOf("customer", ["name", "rank"]), readsOf("core.member", ["name"])];
export const asker = [member("agent")];
const key = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(7), "HKDF", false, ["deriveBits"]);

type Texts = Readonly<Record<string, string | null>>;
const idsOf: Readonly<Record<string, Pick<Collection, "owner" | "id">>> = {
  ...{ ticket: app("col_ticket"), customer: app("col_customer"), sys_member: { owner: "core", id: "col_member" } },
};
const built = tablesOf(engine, model);
export function foldsOf(table: string): string {
  const { owner, id } = idsOf[table] ?? {};
  const tables = built.ok ? built.tables : [];
  const found = tables.find((one) => one.folds && one.collection.owner === owner && one.collection.id === id);
  assert.ok(found, table);
  return found.name;
}

export async function deskFor(t: TestContext, grants: Parameters<typeof desk>[1][string] = everything) {
  const own = await desk(t, { agent: grants }, { model, markKeys: [{ mark: "0a1b2c3d", key }], foreignKeys: false });
  const foldsIn = (session: Session, table: string, number: number, texts: Texts) => {
    const folded = Object.entries(texts).map(([name, value]) => [name, value === null ? null : fold(value)]);
    const row = { workspace_id: session.workspaceId, id: idOf(number), ...Object.fromEntries(folded) };
    return session.run(session.build.insertInto(foldsOf(table)).values(row));
  };
  /** Each with its row of folded forms, as whoever saves a record writes it. */
  const save = (rows: readonly (readonly [number, Texts, object?])[], table = "ticket", workspace = acme) =>
    own.database.transaction(workspace, async (session) => {
      for (const [number, texts, rest = {}] of rows) {
        // `status` is a state of the usual helpdesk, which this one does not have.
        await session.run(
          session.build.insertInto(table).values({
            ...{ workspace_id: workspace, id: idOf(number), version: 1, edit_version: 1 },
            ...{ created_at: "2026-02-01 00:00:00", updated_at: "2026-02-01 00:00:00", ...texts, ...rest },
          }),
        );
        await foldsIn(session, table, number, texts);
      }
    });
  const list = async (sort: string[], rest: object = {}) =>
    numbersOf((await own.find(asker, { sort, limit: 200, ...rest })).records);
  /** One record on each page. */
  const pages = async (sort: string[], limit = 1, rest: object = {}) => {
    const all: number[] = [];
    for (let after: string | undefined, more = true; more; ) {
      const page = await own.find(asker, { sort, limit, ...rest, ...(after && { after }) });
      all.push(...numbersOf(page.records));
      assert.ok(all.length < 100, "This list never ends.");
      [after, more] = [page.next, page.more];
    }
    return all;
  };
  return { ...own, save, list, pages };
}
