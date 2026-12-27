// What comes back of a field with several links, on either end.
import assert from "node:assert/strict";
import { test } from "node:test";
import { as, linkedDesk } from "../delete/support/several-links.ts";
import { acme, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";

const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);

test(`${engine}: a service comes back with its links, but for those to devices that are gone, which the history names`, async (t) => {
  const { devices, services, remove, restore, standing, entries, look, rows, linkAll } = await linkedDesk(t);
  await devices([1, 2, 3, 4]);
  await services([501], [1, 2, 3]);
  await services([502], [4]);
  await linkAll([[501, 501]], "peers");
  await remove("service", 501);
  await remove("service", 502);
  for (const number of [2, 3, 4]) {
    await remove("device", number);
  }
  assert.equal(await restore("service", 501), 3);
  await restore("service", 502);
  assert.deepEqual(
    [await standing(501), await standing(501, "peers")],
    [
      [[1], 3, 3],
      [[501], 3, 3],
    ],
  );
  assert.deepEqual(await standing(502), [[], 3, 3]);
  assert.deepEqual((await entries(501)).at(-1), [3, "restore", [2, 3], []]);
  const [entry] = (await look(as("all"), "service", idOf(501))).entries;
  assert.deepEqual(entry?.fields, [{ field: "devices", added: [], removed: [], unavailable: true }]);
  // Nothing remembers the link any more, so the device comes back without it.
  await restore("device", 2);
  assert.deepEqual(await standing(501), [[1], 3, 3]);
  assert.deepEqual([(await rows(acme))["sys_trash_link"]], [undefined]);
});

test(`${engine}: (S) a device comes back into each service that nobody gave a new list since`, async (t) => {
  const { devices, services, remove, restore, change, standing, entries } = await linkedDesk(t);
  await devices([1, 2, 3]);
  const numbers = range(501, 8);
  await services(numbers, [1, 2]);
  await services([509], [1, 2], { status: "st_shut" });
  await remove("device", 1);
  // Of 501, nothing changes.
  await change(502, { devices: { add: [idOf(3)] } });
  await change(503, { devices: { remove: [idOf(2)] } });
  await change(504, { devices: [idOf(3)] }, { version: 2 });
  await change(505, { devices: [idOf(2)] }, { version: 2 }, "blind");
  // The same list as before changes nothing, so there is no entry of it.
  assert.deepEqual(await change(506, { devices: [idOf(2)] }, { version: 2 }), { version: 2 });
  // It was away in between.
  await remove("service", 507);
  await restore("service", 507);
  await remove("service", 508);
  await restore("device", 1, "devices");
  const now = Object.fromEntries(
    await Promise.all([...numbers, 509].map(async (number) => [number, await standing(number)] as const)),
  );
  assert.deepEqual(now, {
    501: [[1, 2], 3, 1],
    502: [[1, 2, 3], 4, 1],
    503: [[1], 4, 1],
    504: [[3], 3, 3],
    505: [[2], 3, 3],
    506: [[1, 2], 3, 1],
    507: [[1, 2], 5, 4],
    508: undefined,
    509: [[1, 2], 3, 1],
  });
  assert.deepEqual(await entries(501), [
    [2, "update", [1], []],
    [3, "update", [], [1]],
  ]);
  assert.deepEqual((await entries(505)).at(-1), [3, "update", [], [], "whole"]);
});

test(`${engine}: in one action, only a list after the deletion keeps the link away`, async (t) => {
  const { devices, services, act, restore, standing } = await linkedDesk(t);
  await devices([1, 2, 3]);
  await services([501, 502], [1, 2]);
  await act(as("all"), "service.sweep", async (data) => {
    await data("service").get(idOf(501), { lock: true });
    await data("service").update(idOf(501), { devices: [1, 3].map(idOf) }, { version: 1 });
    await data("device").delete(idOf(1));
    await data("service").get(idOf(502), { lock: true });
    await data("service").update(idOf(502), { devices: [idOf(3)] }, { version: 2 });
  });
  assert.deepEqual([(await standing(501))?.[0], (await standing(502))?.[0]], [[3], [3]]);
  await restore("device", 1);
  assert.deepEqual([(await standing(501))?.[0], (await standing(502))?.[0]], [[1, 3], [3]]);
});

test(`${engine}: what comes back is not held to the 1,000 links that a change is`, async (t) => {
  const { devices, services, remove, restore, change, standing } = await linkedDesk(t);
  await devices(range(1, 1002));
  await services([5001], range(1, 1000));
  await remove("device", 1);
  await change(5001, { devices: { add: [idOf(1001)] } });
  await restore("device", 1);
  assert.deepEqual((await standing(5001))?.[0], range(1, 1001));
  await remove("service", 5001);
  await restore("service", 5001);
  assert.deepEqual((await standing(5001))?.[0], range(1, 1001));
});

test(`${engine}: a team brings back its devices and services with every link between them, also in circles`, async (t) => {
  const { add, devices, services, linkAll, remove, restore, rows, standing, look, entries } = await linkedDesk(t);
  await add(acme, [{ collection: "team", id: idOf(901) }]);
  await devices([1, 2], { team: idOf(901) });
  await devices([3]);
  await services([501, 502], [1, 2, 3], { team: idOf(901) });
  await services([503], [1, 2]);
  await linkAll(
    [
      [501, 501],
      [501, 502],
      [502, 501],
      [503, 501],
    ],
    "peers",
  );
  await remove("team", 901);
  // What a deleted service pointed to is told by the rules of today.
  const past = (await look(as("all"), "service", idOf(501))).entries.map(({ kind, fields }) => [kind, fields]);
  assert.deepEqual(past, [["delete", []]]);
  assert.deepEqual(
    [await standing(503), await standing(503, "peers")],
    [
      [[], 2, 1],
      [[], 2, 1],
    ],
  );
  await restore("team", 901);
  assert.deepEqual(
    [await standing(501), await standing(501, "peers")],
    [
      [[1, 2, 3], 3, 3],
      [[501, 502], 3, 3],
    ],
  );
  assert.deepEqual(
    [await standing(502), await standing(502, "peers")],
    [
      [[1, 2, 3], 3, 3],
      [[501], 3, 3],
    ],
  );
  assert.deepEqual(
    [await standing(503), await standing(503, "peers")],
    [
      [[1, 2], 3, 1],
      [[501], 3, 1],
    ],
  );
  assert.deepEqual((await entries(503)).at(-1), [3, "update", [], [1, 2]]);
  const { sys_trash: trash, sys_trash_link: lost } = await rows(acme);
  assert.deepEqual([trash, lost], [undefined, undefined]);
  // The second one of two finds nothing in the trash.
  await remove("device", 1);
  await restore("device", 1);
  await assert.rejects(restore("device", 1), { code: "data.not_found" });
});

test(`${engine}: a service that was deleted before it had such a field comes back without links, and nothing names the field`, async (t) => {
  const { devices, services, remove, restore, rows, standing, look, setTrash } = await linkedDesk(t);
  await devices([1]);
  await services([501], [1]);
  await remove("service", 501);
  const [row] = (await rows(acme))["sys_trash"] ?? [];
  const { "app.fld_devices": _, ...older } = Object(row?.["values"]);
  await setTrash(idOf(501), older);
  await restore("service", 501);
  assert.deepEqual(await standing(501), [[], 3, 3]);
  const [entry] = (await look(as("all"), "service", idOf(501))).entries;
  assert.deepEqual([entry?.kind, entry?.fields], ["restore", []]);
});

test(`${engine}: a team takes its devices out of many services, and they all come back into each`, async (t) => {
  const { add, devices, services, remove, restore, standing } = await linkedDesk(t);
  await add(acme, [{ collection: "team", id: idOf(901) }]);
  // More links than one statement can save.
  const own = range(1, 25);
  await devices(own, { team: idOf(901) });
  await services(range(1001, 450), own);
  await remove("team", 901);
  assert.deepEqual([await standing(1001), await standing(1450)], Array(2).fill([[], 2, 1]));
  await restore("team", 901);
  assert.deepEqual([await standing(1001), await standing(1450)], Array(2).fill([own, 3, 1]));
});
