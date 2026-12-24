// RFC 50 rules 1, 2, 5 and 6 on a server: the name of a member and its folded form (RFC 28).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Database } from "@unpublished/database";
import { addMember, MemberError } from "../src/members.ts";
import { engine, openDesk } from "./support/database.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, birch, ana] = [uuid("aa"), uuid("bb"), uuid("1")];
/** The hash is from another program: SHA-256 of `["fold1","sys_member"]`. */
const folded = "sys_fold1_sys_member_6609a5c022";

async function open(t: TestContext) {
  const { database } = await openDesk(t);
  const add = (name?: string, user?: string, workspace = acme) =>
    addMember(database, workspace, {
      ...{ roles: [], known: [] },
      ...(name === undefined ? {} : { name }),
      ...(user === undefined ? {} : { user }),
    });
  const namesIn = (table: string, workspace: string) =>
    database.read(workspace, async ({ build, rows }) => {
      const all = build.selectFrom(table).select(["id", "name"]).where("workspace_id", "=", workspace);
      return new Map((await rows(all, { id: "id", name: "text" })).map(({ id, name }) => [id, name]));
    });
  /** The name and the folded one of each member. A row that only one table has is `undefined` in the other. */
  const saved = async (workspace = acme) => {
    const [names, folds] = [await namesIn("sys_member", workspace), await namesIn(folded, workspace)];
    return Object.fromEntries(
      [...new Set([...names.keys(), ...folds.keys()])].map((id) => [id, [names.get(id), folds.get(id)]]),
    );
  };
  return { database, add, saved };
}

test(`${engine}: RFC 50 rules 1, 5 and 6: each name stands as it was given and folded, and nothing stands for a missing one`, async (t) => {
  const { add, saved } = await open(t);
  // Outside the first plane, a character is two units in JavaScript and one in the database.
  const longest = "\u{1F600}".repeat(512);
  const made = {
    [await add("M\u00fcller")]: ["M\u00fcller", "muller"],
    // Two signs for one letter. The database gets the one of NFC, as for each other text.
    [await add("Mu\u0308ller")]: ["M\u00fcller", "muller"],
    [await add("Tom")]: ["Tom", "tom"],
    [await add("Tom")]: ["Tom", "tom"],
    [await add("")]: ["", ""],
    [await add("x".repeat(512))]: ["x".repeat(512), "x".repeat(512)],
    [await add(longest)]: [longest, longest],
    [await add()]: [null, null],
  };
  assert.equal(Object.keys(made).length, 8);
  assert.deepEqual(await saved(), made);
});

test(`${engine}: (S) RFC 50 rule 5: a name that breaks the rule is refused before anything is written, and is not repeated`, async (t) => {
  const { database, add, saved } = await open(t);
  const refuse = () => assert.fail("The database was asked.");
  const gone: Database = { ...database, read: refuse, transaction: refuse };
  for (const name of ["Zanzibar".repeat(65), "Zanzibar\u0000", "Zanzibar\ud800", 7 as unknown as string]) {
    await assert.rejects(addMember(gone, acme, { roles: [], known: [], name }), (error) => {
      assert.ok(error instanceof MemberError);
      assert.deepEqual([error.code, error.role], ["input.invalid", undefined]);
      assert.match(error.message, /^Expected as the name: a text/);
      assert.doesNotMatch(inspect(error, { depth: null, showHidden: true }), /Zanzibar/);
      return true;
    });
  }
  await assert.rejects(add("x".repeat(513)), MemberError);
  assert.deepEqual(await saved(), {});
});

test(`${engine}: RFC 50 rule 2: one user has a name in each workspace, and who is a member already keeps theirs`, async (t) => {
  const { add, saved } = await open(t);
  const [here, there] = [await add("Ana", ana), await add("Dr. Ana", ana, birch)];
  assert.deepEqual([await add("Another", ana), await add(undefined, ana)], [here, here]);
  assert.deepEqual(
    [await saved(), await saved(birch)],
    [{ [here]: ["Ana", "ana"] }, { [there]: ["Dr. Ana", "dr. ana"] }],
  );
});

test(`${engine}: RFC 50 rule 5: the same user twice at once with two names is one member with one name and its folded form`, async (t) => {
  const { add, saved } = await open(t);
  const [first, second] = await Promise.all([add("Ana", ana), add("BEA", ana)]);
  assert.equal(first, second);
  const { [first]: names, ...others } = await saved();
  assert.deepEqual(others, {});
  assert.ok(["Ana,ana", "BEA,bea"].includes(String(names)), String(names));
});

test(`${engine}: (S) RFC 50 rule 5: if the folded name cannot be written, there is no member, and no error tells the name`, async (t) => {
  const { database, add, saved } = await open(t);
  const broken: Database = {
    ...database,
    transaction: (workspace, run) =>
      database.transaction(workspace, (session) =>
        run({
          ...session,
          run: (query) => {
            const isFolded = query.compile().sql.includes(folded);
            // The same row once more, so the server itself refuses the second one.
            return isFolded ? session.run(query).then(() => session.run(query)) : session.run(query);
          },
        }),
      ),
  };
  const adding = addMember(broken, acme, { roles: [], known: [], name: "Zanzibar" });
  await assert.rejects(adding, (error) => {
    assert.doesNotMatch(inspect(error, { depth: null, showHidden: true }), /zanzibar/i);
    return true;
  });
  assert.deepEqual(await saved(), {});
  await add("Zanzibar");
});
