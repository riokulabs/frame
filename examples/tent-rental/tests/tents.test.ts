// No line of this app asks whether something is free. That it is given out once stands in schema/, as "takes".
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type TestWorkspace, testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

/** A shop with one tent and ten chairs, and its clerk. */
async function shopIn(company: TestWorkspace) {
  const clerk = await company.member({ roles: ["clerk"] });
  const tent = String((await clerk.run("tent.create", { name: "Lodge" })).id);
  const stock = String((await clerk.run("stock.create", { name: "Chairs", chairs: 10 })).id);
  const bookings = async () => (await clerk.find({ from: "booking" })).records;
  return { clerk, tent, stock, bookings };
}
/** A day in July, with its hour. It lies far ahead: what is over takes nothing any more. */
const at = (day: number, time = "10:00") => `2099-07-0${day}T${time}:00.000Z`;
const between = (start: string, end: string) => ({ start, end });
/** The status and the whole answer, but for the number of the request. */
async function heard(answer: Response) {
  const { request: _, id: made, ...body } = (await answer.json()) as Record<string, unknown>;
  return made === undefined ? [answer.status, body] : [answer.status];
}
/** No name, no other booking, and not when it is free again. */
const taken = (...fields: string[]) => [
  409,
  { title: "It is taken.", status: 409, code: "allocation.taken", fields, retry: false },
];

test("of ten who want the same tent at the same moment, one gets it, and only that booking is saved", async () => {
  const company = await app.workspace();
  const { tent, bookings } = await shopIn(company);
  const customers = await Promise.all(Array.from({ length: 10 }, () => company.member({ roles: ["customer"] })));
  const answers = await Promise.all(
    customers.map(async (one) => {
      const answer = await one.post("/api/v1/bookings", { body: { tent, period: between(at(4), at(6)) } });
      return { status: answer.status, body: (await answer.json()) as { id?: string; code?: string } };
    }),
  );
  const [yes, ...others] = answers.toSorted((a, b) => a.status - b.status);
  assert.equal(yes?.status, 201);
  assert.deepEqual(
    others.map(({ status, body }) => [status, body.code]),
    Array(9).fill([409, "allocation.taken"]),
  );
  assert.deepEqual(
    (await bookings()).map(({ id }) => id),
    [yes.body.id],
  );
});

test("a tent is cleaned for two hours after a booking, and whoever is refused hears nothing of who has it", async () => {
  const company = await app.workspace();
  const { clerk, tent, bookings } = await shopIn(company);
  await clerk.run("booking.create", { tent, period: between(at(4), at(6)) });
  const customer = await company.member({ roles: ["customer"] });
  const book = async (start: string) =>
    heard(await customer.post("/api/v1/bookings", { body: { tent, period: between(start, at(8)) } }));
  assert.deepEqual(await book(at(5)), taken("tent", "period"));
  assert.deepEqual(await book(at(6, "11:59")), taken("tent", "period"));
  assert.equal((await bookings()).length, 1);
  assert.deepEqual(await book(at(6, "12:00")), [201]);
  assert.equal((await customer.find({ from: "booking" })).records.length, 1, "they see only their own");
});

test("a booking that is canceled gives the tent back", async () => {
  const company = await app.workspace();
  const { clerk, tent } = await shopIn(company);
  const body = { tent, period: between(at(4), at(6)) };
  const { id } = await clerk.run("booking.create", body);
  assert.deepEqual(await heard(await clerk.post("/api/v1/bookings", { body })), taken("tent", "period"));
  await clerk.run("booking.cancel", { id: String(id), version: 1 });
  assert.deepEqual(await heard(await clerk.post("/api/v1/bookings", { body })), [201]);
});

test("of ten chairs, no more than ten are out at any moment", async () => {
  const company = await app.workspace();
  const { clerk, stock } = await shopIn(company);
  const lend = async (chairs: number, start: number, end: number) =>
    heard(await clerk.post("/api/v1/loans", { body: { stock, chairs, period: between(at(start), at(end)) } }));
  assert.deepEqual(await lend(6, 4, 5), [201]);
  assert.deepEqual(await lend(5, 4, 6), taken("stock", "period", "chairs"));
  assert.deepEqual(await lend(4, 4, 6), [201]);
});
