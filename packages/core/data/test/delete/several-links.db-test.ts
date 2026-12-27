// Deleting a record at either end of a field with several links.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError } from "../../src/error.ts";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { as, linkedDesk } from "./support/several-links.ts";

const range = (from: number, count: number) => Array.from({ length: count }, (_, index) => from + index);
const heard = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => assert.fail("It was deleted."),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof DataError, String(error));
  return { code: error.code, message: error.message, fields: error.fields };
};

test(`${engine}: (S) a device that something points to stays, and the refusal is the same whether the service is hidden or has many`, async (t) => {
  const { devices, services, remove, others, countOf, act, standing } = await linkedDesk(t, "restrict");
  await devices(range(1, 1010));
  await services([5001], [1]);
  await services([5002], range(2, 1000));
  const inUse = { code: "data.in_use", message: "A record of service points to this one.", fields: [] };
  assert.deepEqual(await heard(remove("device", 1)), inUse);
  assert.deepEqual(await heard(remove("device", 2)), inUse);
  assert.deepEqual(await heard(remove("device", 1, "devices")), inUse);
  const by = (role: "all" | "devices", number: number) => () =>
    others.act(as(role), "device.delete", (data) => data("device").delete(idOf(number)));
  const counts = [await countOf(by("all", 1)), await countOf(by("devices", 1)), await countOf(by("devices", 2))];
  assert.deepEqual(counts, Array(3).fill(counts[0]));
  // Whoever may not delete hears nothing of it, linked or not.
  const denied = await heard(remove("device", 1, "reader"));
  assert.equal(denied.code, "access.denied");
  assert.deepEqual(await heard(remove("device", 1010, "reader")), denied);
  // Of two collections, it is always the first by its name, hidden or not.
  await act(as("all"), "report.create", (data) => data("report").create({ id: idOf(6001), devices: [idOf(1)] }));
  const ofReport = { ...inUse, message: "A record of report points to this one." };
  assert.deepEqual(
    [await heard(remove("device", 1)), await heard(remove("device", 1, "devices"))],
    [ofReport, ofReport],
  );
  assert.deepEqual(await standing(5001), [[1], 1, 1]);
});

test(`${engine}: (S) a deleted device is in no service any more, and nothing else of them changes, also in another company`, async (t) => {
  const { devices, services, remove, standing, entries, rows, linkAll } = await linkedDesk(t);
  for (const workspace of [acme, birch]) {
    await devices([1, 2, 3], {}, workspace);
    await services([501], [1, 2], {}, workspace);
  }
  await services([502], [1], { status: "st_shut" });
  await services([503], [2, 3]);
  await linkAll([[501, 502]], "peers");
  // Whoever deletes it does not even know that there are services.
  await remove("device", 1, "devices");
  assert.deepEqual(
    [await standing(501), await standing(502), await standing(503)],
    [
      [[2], 2, 1],
      [[], 2, 1],
      [[2, 3], 1, 1],
    ],
  );
  assert.deepEqual(await standing(501, "peers"), [[502], 2, 1]);
  assert.deepEqual(await entries(501), [[2, "update", [1], []]]);
  const { sys_trash_link: lost = [] } = await rows(acme);
  assert.deepEqual(
    lost.map(({ record, field, target, version }) => [record, field, target, version]),
    [501, 502].map((record) => [idOf(record), "app.fld_devices", idOf(1), 2]),
  );
  assert.deepEqual(await standing(501, "devices", birch), [[1, 2], 1, 1]);
});

test(`${engine}: two devices of one deletion are one change of a service, which counts once towards the 500`, async (t) => {
  const { add, devices, services, remove, standing, entries } = await linkedDesk(t);
  for (const team of [901, 902]) {
    await add(acme, [{ collection: "team", id: idOf(team) }]);
    await devices([team + 10, team + 20], { team: idOf(team) });
  }
  await devices([7]);
  // With the team and its two devices, that makes 500, and one more.
  await services(range(1001, 497), [911, 921, 7]);
  await services(range(2001, 498), [912, 922]);
  assert.equal((await heard(remove("team", 902))).code, "data.too_many_records");
  assert.deepEqual(await standing(2001), [[912, 922], 1, 1]);
  await remove("team", 901);
  assert.deepEqual([await standing(1001), await standing(1497)], Array(2).fill([[7], 2, 1]));
  const both = [[2, "update", [911, 921], []]];
  assert.deepEqual([await entries(1001), await entries(1497)], [both, both]);
});

test(`${engine}: one deletion takes 25,000 links away at most, those of what it deletes and of what stays together`, async (t) => {
  const { add, devices, services, remove, standing } = await linkedDesk(t);
  await add(acme, [{ collection: "team", id: idOf(1901) }]);
  await devices(range(1, 1000));
  await services(range(1001, 25), range(1, 1000), { team: idOf(1901) });
  // One more, of a service that stays, to a device that goes.
  await devices([1911], { team: idOf(1901) });
  await services([3001], [1911]);
  assert.deepEqual(await heard(remove("team", 1901)), {
    code: "data.too_many_records",
    message: "One action changes 500 records at most, and one deletion takes 25,000 links away at most.",
    fields: [],
  });
  assert.deepEqual(await standing(3001), [[1911], 1, 1]);
  await remove("device", 1911);
  await remove("team", 1901);
  assert.equal(await standing(1001), undefined);
});

test(`${engine}: a deleted service leaves its devices as they are, and the trash has all of its links in order`, async (t) => {
  const { devices, services, linkAll, remove, rows, tableOf, add } = await linkedDesk(t);
  await devices([3, 1, 2]);
  await services([501], [3, 1, 2]);
  // One that points to itself, and two that point to each other and go together.
  await add(acme, [{ collection: "team", id: idOf(901) }]);
  await services([502, 503], [2], { team: idOf(901) });
  await linkAll(
    [
      [501, 501],
      [502, 503],
      [503, 502],
      [503, 503],
    ],
    "peers",
  );
  const before = (await rows(acme))["device"];
  await remove("service", 501);
  await remove("team", 901);
  const after = await rows(acme);
  assert.deepEqual(after["device"], before);
  assert.deepEqual(
    [after["service"], after[tableOf("devices")], after[tableOf("peers")]],
    [undefined, undefined, undefined],
  );
  const kept = Object.fromEntries(
    (after["sys_trash"] ?? []).map(({ record, values }) => [
      record as string,
      [Object(values)["app.fld_devices"], Object(values)["app.fld_peers"]],
    ]),
  );
  assert.deepEqual(kept[idOf(501)], [[1, 2, 3].map(idOf), [idOf(501)]]);
  assert.deepEqual(kept[idOf(502)], [[idOf(2)], [idOf(503)]]);
  assert.deepEqual(kept[idOf(503)], [[idOf(2)], [502, 503].map(idOf)]);
});

test(`${engine}: (S) nobody waits for ever, and no link leads to nobody, when both ends change at the same moment`, async (t) => {
  const { devices, services, act, others, rows, tableOf, restore, remove } = await linkedDesk(t);
  const rounds = range(0, 50);
  const [first, second] = [range(1000, 50), range(2000, 50)];
  await devices([...first, ...second]);
  await services(range(3000, 50), []);
  await services(range(4000, 50), []);
  const settled: PromiseSettledResult<unknown>[] = [];
  const meet = async (...both: Promise<unknown>[]) => settled.push(...(await Promise.allSettled(both)));
  const link = (service: number, ...to: number[]) =>
    others.act(as("all"), "service.update", (data) =>
      data("service").update(idOf(service), { devices: { add: to.map(idOf) } }),
    );
  const gone = (desk: Pick<typeof others, "act">, collection: string, number: number) =>
    desk.act(as("all"), `${collection}.delete`, (data) => data(collection).delete(idOf(number)));
  for (const at of rounds) {
    // Somebody links a device that is deleted.
    await meet(link(3000 + at, 1000 + at), gone({ act }, "device", 1000 + at));
    // Two devices that share two services.
    await devices([5000 + at, 6000 + at]);
    await link(3000 + at, 5000 + at, 6000 + at);
    await link(4000 + at, 6000 + at, 5000 + at);
    await meet(gone({ act }, "device", 5000 + at), gone(others, "device", 6000 + at));
    // A service is deleted while a device is added to it, and its device goes while it comes back.
    await meet(link(4000 + at, 2000 + at), gone({ act }, "service", 4000 + at));
    await meet(restore("service", 4000 + at), gone(others, "device", 2000 + at));
  }
  const codes = settled.flatMap((one) => (one.status === "rejected" ? [(one.reason as { code?: string }).code] : []));
  assert.deepEqual(new Set(codes).difference(new Set(["data.not_found", "database.conflict"])), new Set());
  assert.ok(codes.filter((code) => code === "database.conflict").length <= 4, codes.join());
  const all = await rows(acme);
  const there = new Set([...(all["device"] ?? []), ...(all["service"] ?? [])].map(({ id }) => id));
  const links = all[tableOf("devices")] ?? [];
  assert.deepEqual(
    links.filter(({ record, target }) => !there.has(record) || !there.has(target)),
    [],
  );
  await assert.rejects(remove("device", 1000), { code: "data.not_found" });
});
