// RFC 27 rules 51 to 54 in a running app: a route gives the mark of the next page to its caller, and `each` in a route.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, codeOf, joined, kim, started } from "../support/app-with-rest.ts";

const files = {
  "schema/song.json": {
    ...{ format: 1, id: "col_song", name: "song", plural: "songs", scope: "workspace" },
    fields: [{ id: "fld_song_name", name: "name", type: "string", required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: [
      allow("song.create"), allow("song.read"), allow("song.update"),
      allow("song.look"), allow("song.fill"), allow("song.cheer")] });
    export const librarian = defineRole("librarian", { grants: [allow("song.read")] });`,
  "routes/songs.ts": `import { route, string, text } from "@unpublished/sdk";
    const pageOf = async (data: any, { after, sort = "name" }: any) => {
      const { records, next } = await data.song.find({ sort: [sort], limit: 2, ...(after !== undefined && { after }) });
      return { names: records.map(({ name }: any) => name), next };
    };
    const query = { after: text(), sort: string() };
    export const list = route("GET /songs", { query, handle: ({ data, query }) => pageOf(data, query) });
    export const all = route("GET /all-songs", {
      query, runsAs: "librarian", handle: ({ data, query }) => pageOf(data, query) });
    export const look = route("POST /look", {
      query, writes: ["song"], action: "song.look", handle: ({ data, query }) => pageOf(data, query) });
    export const fill = route("POST /fill", { writes: ["song"], action: "song.fill",
      async handle({ data }) {
        for (let index = 0; index < 250; index += 1) await data.song.create({ name: "song " + index });
        return {};
      } });
    export const cheer = route("POST /cheer", { writes: ["song"], action: "song.cheer",
      async handle({ data }: any) {
        let changed = 0;
        for await (const { id, version, name } of data.song.each({})) {
          await data.song.update(id, { name: name + "!" }, { version });
          changed += 1;
        }
        return { changed };
      } });
    export const counted = route("GET /counted", {
      async handle({ data }: any) {
        const [names, counts]: [string[], number[]] = [[], []];
        for await (const { name } of data.song.each({ sort: ["name"] })) {
          names.push(name);
          if (names.length % 100 === 0) counts.push(await data.song.count());
        }
        const { records } = await data.song.find({ where: { name: names[7] } });
        return { found: records.map(({ name }: any) => name === names[7]), all: names.length, cheeredOnce: names.filter((name) => /[^!]!$/.test(name)).length, counts };
      } });`,
};

test("(S) the mark that a route gives leads to the next page, also after a new start, and for nobody else and nothing else", async (t) => {
  const desk = await started(t, undefined, {}, files);
  for (const as of [ana, kim]) {
    await joined(desk.database, desk.workspace, as, "lead");
  }
  for (const name of ["a", "b", "c"]) {
    assert.equal((await desk.send("POST", "/api/v1/songs", { as: ana, body: { name } })).status, 201);
  }
  const { json: first } = await desk.send("GET", "/songs", { as: ana });
  const { json: ofRole } = await desk.send("GET", "/all-songs", { as: ana });
  assert.deepEqual([first.names, ofRole.names, typeof first.next], [["a", "b"], ["a", "b"], "string"]);

  desk.tell("SIGTERM");
  assert.equal((await desk.ended).status, 0);
  await desk.start();
  const after = (mark: string) => `after=${encodeURIComponent(mark)}`;
  // The last page has no mark. The code of an action finds with the same rights, so it takes the same mark.
  for (const [method, address] of [
    ["GET", `/songs?${after(first.next)}`],
    ["GET", `/all-songs?${after(ofRole.next)}`],
    ["POST", `/look?${after(first.next)}`],
  ] as const) {
    assert.deepEqual((await desk.send(method, address, { as: ana })).json, { names: ["c"] }, address);
  }
  for (const [method, address, as] of [
    ["GET", `/songs?${after(first.next)}`, kim],
    ["GET", `/songs?sort=-name&${after(first.next)}`, ana],
    ["GET", `/all-songs?${after(first.next)}`, ana],
    ["GET", `/songs?${after(ofRole.next)}`, ana],
    ["POST", `/look?${after(first.next)}`, kim],
  ] as const) {
    assert.deepEqual(codeOf(await desk.send(method, address, { as })), [422, "data.page_mark_invalid"], address);
  }
});

test("a loop over every record changes each one once in an action, and holds no connection while the code asks something else", async (t) => {
  const { send, database, workspace } = await started(t, undefined, { APP__CORE__DATABASE_CONNECTIONS: "1" }, files);
  await joined(database, workspace, ana, "lead");
  assert.equal((await send("POST", "/fill", { as: ana })).status, 200);
  assert.deepEqual((await send("POST", "/cheer", { as: ana })).json, { changed: 250 });
  assert.deepEqual((await send("GET", "/counted", { as: ana })).json, {
    ...{ found: [true], all: 250, cheeredOnce: 250, counts: [250, 250] },
  });
});
