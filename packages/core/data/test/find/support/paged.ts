// Tickets with a field of each kind that a list can be sorted by, and a short way to go through all pages.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { Page } from "@unpublished/contracts";
import type { Database, Session } from "@unpublished/database";
import type { Field, Model } from "@unpublished/schema";
import { acme, app, collection, desk, free, idOf, member, numbersOf, readsOf, sendingBy } from "./desk.ts";

const field = (name: string, type: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type, ...free, ...rest }) as Field;
const state = (id: string, name: string) => ({ id, name, category: "active", effects: [] });
const by = (name: string) => [{ field: app(`fld_${name}`) }];
export const names = ["number", "team", "priority", "status", "due", "weight", "shelf", "badge", "visit", "customer"];
export const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, core: [] },
  collections: [
    collection(
      "ticket",
      [
        ...[field("number", "number", { required: true }), field("team", "string", { max: 20 })],
        field("priority", "enum", { options: ["low", "normal", "high"] }),
        field("status", "state", {
          ...{ initial: app("st_open"), transitions: [] },
          states: [state("st_open", "opened"), state("st_wait", "waiting"), state("st_done", "closed")],
        }),
        ...[field("due", "datetime"), field("weight", "integer", { required: true }), field("shelf", "integer")],
        ...[field("badge", "integer", { unique: true }), field("visit", "zonedDatetime")],
        field("customer", "relation", { target: app("col_customer"), global: false, onDelete: "unlink" }),
      ],
      [by("weight"), by("shelf"), by("due")],
    ),
    collection("customer", [field("number", "number", { required: true }), field("name", "string", { max: 20 })]),
  ],
};
export const everything = [readsOf("ticket", names), readsOf("customer", ["number", "name"])];
export const asker = [member("agent")];
const key = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(7), "HKDF", false, ["deriveBits"]);
const markKeys = [{ mark: "0a1b2c3d", key }];
export const deskFor = (t: TestContext, roles: Parameters<typeof desk>[1] = { agent: everything }) =>
  desk(t, roles, { model, markKeys });
type Desk = Awaited<ReturnType<typeof deskFor>>;
type Rows = Parameters<Desk["saveIn"]>[1];

/** Tickets with these columns, numbered from 1, and what every ticket needs. */
export const small = (...tickets: readonly object[]): Rows =>
  tickets.map((columns, index) => [index + 1, { number: index + 1, weight: 0, ...columns }] as const);

/** Every page of the question, until one says that it is the last. `between` runs before each page after the first. */
export async function pagesOf(
  { find }: Desk,
  question: object,
  between: (page: Page, index: number) => unknown = () => {},
) {
  const pages = [await find(asker, question)];
  for (let last = pages[0]; last?.more; last = pages.at(-1)) {
    assert.ok(last.next !== undefined && pages.length < 200, "This list never ends.");
    await between(last, pages.length);
    const { offset, ...rest } = question as { offset?: number };
    pages.push(await find(asker, { ...rest, after: last.next }));
  }
  assert.equal(pages.at(-1)?.next, undefined);
  return pages.map(({ records }) => numbersOf(records));
}

/** Of three tickets, one has no due date, badge or shelf. Many have the same due date, weight and shelf. */
function ticket(number: number) {
  const isThird = number % 3 === 0;
  return {
    ...{ number, weight: number % 4, priority: [null, "low", "normal", "high", "a new one"][number % 5] },
    ...{ due: isThird ? null : `2026-01-0${1 + (number % 7)} 08:00:00`, shelf: isThird ? null : number % 50 },
    badge: isThird ? null : 1_000_000 - number,
  };
}
export async function fill(session: Session, count: number) {
  const moment = "2026-02-01 00:00:00";
  const always = { version: 1, edit_version: 1, status: "st_open", created_at: moment, updated_at: moment };
  for (let from = 1; from <= count; from += 4000) {
    const rows = Array.from({ length: Math.min(4000, count - from + 1) }, (_, index) => {
      const number = from + index;
      return { workspace_id: session.workspaceId, id: idOf(number), ...always, ...ticket(number) };
    });
    await session.run(session.build.insertInto("ticket").values(rows));
  }
}
/** The workspace, with every statement that is sent through it. */
export async function counted<T>(
  database: Database,
  run: (at: Session, sent: Parameters<Session["rows"]>[0][]) => Promise<T>,
) {
  return database.read(acme, (session) => {
    const sent: Parameters<Session["rows"]>[0][] = [];
    const rows: Session["rows"] = (query, shape) => {
      sent.push(query);
      return session.rows(query, shape);
    };
    return run(sendingBy(session, rows), sent);
  });
}
