// What happens to a record that somebody adds or changes at the moment in which another one is deleted (RFC 25 rules 3 and 4).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { DatabaseError } from "@unpublished/database";
import { DataError } from "../../src/error.ts";
import { acme, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { deletingFor, type Given } from "./support/deleting.ts";
import { link, modelOf } from "./support/models.ts";

const model = modelOf({
  ...{ team: [], ticket: [link("team", "team", "unlink")] },
  task: [link("ticket", "ticket", "cascade", true)],
});
type Desk = Awaited<ReturnType<typeof deletingFor>>;
interface Meeting {
  readonly what: string;
  readonly root: "team" | "ticket";
  /** What is there before, beside the record that is deleted. */
  readonly there: (root: string, other: string) => readonly Given[];
  readonly meets: (desk: Desk, root: string, other: string) => Promise<unknown>;
}
const elsewhere = idOf(1);
const task = (id: string, ticket: string) => ({ collection: "task", id, values: { ticket } });
const meetings: readonly Meeting[] = [
  {
    ...{ what: "a task is added", root: "ticket", there: () => [] },
    meets: ({ add }, root, other) => add(acme, [task(other, root)]),
  },
  {
    ...{ what: "a task is moved to it", root: "ticket", there: (_, other) => [task(other, elsewhere)] },
    meets: ({ set }, root, other) => set(acme, task(other, root)),
  },
  {
    ...{ what: "a ticket gets the team", root: "team", there: (_, id) => [{ collection: "ticket", id }] },
    meets: ({ set }, team, id) => set(acme, { collection: "ticket", id, values: { team } }),
  },
  {
    ...{ what: "its task is deleted too", root: "ticket", there: (root, other) => [task(other, root)] },
    meets: ({ remove }, _, other) => remove(acme, "task", other),
  },
];

/** The code of the refusal, or nothing. Whoever tried it four times in vain gets `system.busy` from the framework. */
function codeOf(done: PromiseSettledResult<unknown>): string | undefined {
  if (done.status === "fulfilled") {
    return undefined;
  }
  const { reason } = done;
  assert.ok(reason instanceof DataError || reason instanceof DatabaseError, String(reason));
  return reason.code;
}

async function meet(t: TestContext, { what, root, there, meets }: Meeting) {
  const desk = await deletingFor(t, model);
  const rounds = Array.from({ length: 200 }, (_, index) => ({
    id: idOf(100_000 + index),
    other: idOf(200_000 + index),
  }));
  await desk.add(acme, [{ collection: "ticket", id: elsewhere }]);
  await desk.add(
    acme,
    rounds.flatMap(({ id, other }) => [{ collection: root, id }, ...there(id, other)]),
  );
  const codes: (string | undefined)[] = [];
  for (const [index, { id, other }] of rounds.entries()) {
    const later = async () => {
      await new Promise((go) => setTimeout(go, index % 5));
      return meets(desk, id, other);
    };
    const [deleted, met] = await Promise.allSettled([desk.remove(acme, root, id), later()]);
    const code = codeOf(deleted);
    assert.ok(code === undefined || code === "database.conflict", `${what}: ${code}`);
    codes.push(code, codeOf(met));
  }
  const busy = codes.filter((code) => code === "database.conflict").length;
  assert.ok(busy <= 2, `${what}: ${busy} of 200 were busy`);
  assert.deepEqual(
    new Set(codes).difference(new Set([undefined, "data.not_found", "database.conflict"])),
    new Set(),
    what,
  );
  // Whatever is left points to a record that is there.
  const all = await desk.rows(acme);
  const ids = new Set([...(all["team"] ?? []), ...(all["ticket"] ?? [])].map(({ id }) => id));
  const links = [...(all["task"] ?? []), ...(all["ticket"] ?? [])].map(
    (row) => row["ticket_id"] ?? row["team_id"] ?? null,
  );
  assert.deepEqual(
    links.filter((to) => to !== null && !ids.has(to)),
    [],
    what,
  );
  assert.ok((all[root] ?? []).length <= busy + (root === "ticket" ? 1 : 0), what);
}

test(`${engine}: (S) S-049.3: nothing is left pointing to a ticket or a team that is deleted at the same moment`, async (t) => {
  for (const meeting of meetings) {
    await meet(t, meeting);
  }
});
